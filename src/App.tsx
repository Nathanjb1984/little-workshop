import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import './App.css'
import { useWhisper } from './hooks/useWhisper'
import { useMonsterVoice } from './hooks/useMonsterVoice'

type Cell = {
  row: number
  col: number
}

type DirectionKey = 'up' | 'down' | 'left' | 'right'

type GamePhase = 'idle' | 'countdown' | 'running' | 'escaped' | 'caught' | 'timeup'

type ScoreOutcome = 'Escaped' | 'Caught' | 'Time'

type ScoreEntry = {
  id: number
  outcome: ScoreOutcome
  moves: number
  timeRemaining: number
  timestamp: string
  level: string
}

type MonsterPacing = {
  baseDelay: number
  randomBonus: number
  closeBuffer: number
  minDelay: number
  hesitationChance: number
}

type LevelConfig = {
  id: number
  title: string
  blueprint: readonly string[]
  timer: number
  wallDuration: number
  description: string
  monsterPacing?: Partial<MonsterPacing>
}

const MONSTER_PACING_DEFAULT: MonsterPacing = {
  baseDelay: 1500,
  randomBonus: 500,
  closeBuffer: 220,
  minDelay: 900,
  hesitationChance: 0.35,
}

const LEVELS: LevelConfig[] = [
  {
    id: 1,
    title: 'Echo Entry',
    blueprint: [
      'M..#..E',
      '.#.#.#.',
      '.#H..#.',
      '....#..',
      '##.##.#',
      '.......',
      'S##.##.',
    ],
    timer: 75,
    wallDuration: 60,
    description: 'Lucy relearns the first loop. Moderate timers and short halls.',
    monsterPacing: {
      baseDelay: 1900,
      randomBonus: 600,
      minDelay: 1150,
      hesitationChance: 0.45,
      closeBuffer: 260,
    },
  },
  {
    id: 2,
    title: 'Whisper Gallery',
    blueprint: [
      'M..#E..',
      '.##.#.#',
      '..H....',
      '.#.#.##',
      '..#....',
      '.#...##',
      'S..#..#',
    ],
    timer: 70,
    wallDuration: 55,
    description: 'Longer corridors with narrow chokepoints. The whisper learns new paths.',
    monsterPacing: {
      baseDelay: 1450,
      randomBonus: 500,
      minDelay: 900,
      hesitationChance: 0.3,
      closeBuffer: 230,
    },
  },
  {
    id: 3,
    title: 'Clockwork Depths',
    blueprint: [
      'M.#..E.',
      '.#.#.##',
      '..H....',
      '###.#.#',
      '...#...',
      '.##.#.#',
      'S..#..#',
    ],
    timer: 65,
    wallDuration: 50,
    description: 'Final loop with twisting cul-de-sacs. Time is tight and walls are closer.',
    monsterPacing: {
      baseDelay: 1250,
      randomBonus: 450,
      minDelay: 750,
      hesitationChance: 0.2,
      closeBuffer: 280,
    },
  },
]

const COUNTDOWN_START = 3

const directionMap: Record<DirectionKey, { label: string; icon: string; delta: Cell }> = {
  up: { label: 'North', icon: '↑', delta: { row: -1, col: 0 } },
  down: { label: 'South', icon: '↓', delta: { row: 1, col: 0 } },
  left: { label: 'West', icon: '←', delta: { row: 0, col: -1 } },
  right: { label: 'East', icon: '→', delta: { row: 0, col: 1 } },
}

const neighborVectors = Object.values(directionMap).map((entry) => entry.delta)

const cellKey = (row: number, col: number) => `${row}-${col}`

const parseKey = (key: string): Cell => {
  const [row, col] = key.split('-').map(Number)
  return { row, col }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const buildMapArtifacts = (
  blueprint: readonly string[],
): {
  walkable: Set<string>
  start: Cell
  exit: Cell
  heart: Cell
  monster: Cell
  gridSize: number
  carvedCells: string[]
} => {
  const walkable = new Set<string>()
  let start: Cell | null = null
  let exit: Cell | null = null
  let heart: Cell | null = null
  let monster: Cell | null = null

  const gridSize = blueprint.length

  blueprint.forEach((row, rowIndex) => {
    if (row.length !== gridSize) {
      throw new Error('Grid rows must remain square')
    }
    row.split('').forEach((char, colIndex) => {
      const key = cellKey(rowIndex, colIndex)
      if (char !== '#') {
        walkable.add(key)
      }
      if (char === 'S') {
        start = { row: rowIndex, col: colIndex }
      }
      if (char === 'E') {
        exit = { row: rowIndex, col: colIndex }
      }
      if (char === 'H') {
        heart = { row: rowIndex, col: colIndex }
      }
      if (char === 'M') {
        monster = { row: rowIndex, col: colIndex }
      }
    })
  })

  if (!start || !exit || !heart || !monster) {
    throw new Error('Blueprint missing a required marker (S, E, H, M)')
  }

  const { walkable: stabilizedWalkable, carvedCells } = ensurePathIntegrity(walkable, [start, heart, exit], gridSize)

  return {
    walkable: stabilizedWalkable,
    start: start!,
    exit: exit!,
    heart: heart!,
    monster: monster!,
    gridSize,
    carvedCells,
  }
}

const isInsideGrid = (row: number, col: number, gridSize: number) =>
  row >= 0 && row < gridSize && col >= 0 && col < gridSize

const canEnterCell = (
  row: number,
  col: number,
  exitUnlocked: boolean,
  gridSize: number,
  walkable: Set<string>,
  exitKey: string,
) => {
  if (!isInsideGrid(row, col, gridSize)) {
    return false
  }
  const key = cellKey(row, col)
  if (!walkable.has(key)) {
    return false
  }
  if (key === exitKey && !exitUnlocked) {
    return false
  }
  return true
}

const getNextStep = (
  from: Cell,
  to: Cell,
  exitUnlocked: boolean,
  walkable: Set<string>,
  exitKey: string,
  gridSize: number,
): Cell | null => {
  if (from.row === to.row && from.col === to.col) {
    return from
  }

  const startKey = cellKey(from.row, from.col)
  const targetKey = cellKey(to.row, to.col)
  const queue: Cell[] = [from]
  const visited = new Set<string>([startKey])
  const parent = new Map<string, string | null>([[startKey, null]])
  let goalKey: string | null = null

  while (queue.length > 0) {
    const current = queue.shift() as Cell
    const currentKey = cellKey(current.row, current.col)

    for (const delta of neighborVectors) {
      const nextRow = current.row + delta.row
      const nextCol = current.col + delta.col
      const nextKey = cellKey(nextRow, nextCol)

      if (visited.has(nextKey)) {
        continue
      }
      if (!canEnterCell(nextRow, nextCol, exitUnlocked, gridSize, walkable, exitKey)) {
        continue
      }

      visited.add(nextKey)
      parent.set(nextKey, currentKey)

      if (nextKey === targetKey) {
        goalKey = nextKey
        queue.length = 0
        break
      }

      queue.push({ row: nextRow, col: nextCol })
    }
  }

  if (!goalKey) {
    return null
  }

  let stepKey = goalKey
  let prevKey = parent.get(stepKey)

  while (prevKey && prevKey !== startKey) {
    stepKey = prevKey
    prevKey = parent.get(stepKey) ?? null
  }

  return parseKey(stepKey)
}

const ensurePathIntegrity = (walkable: Set<string>, checkpoints: Cell[], gridSize: number) => {
  const carvedCells: string[] = []
  let current = checkpoints[0]
  for (let index = 1; index < checkpoints.length; index += 1) {
    const target = checkpoints[index]
    const path = findPathAcrossWalls(current, target, gridSize)
    if (!path) {
      continue
    }
    path.forEach((cell) => {
      const key = cellKey(cell.row, cell.col)
      if (!walkable.has(key)) {
        walkable.add(key)
        carvedCells.push(key)
      }
    })
    current = target
  }
  return { walkable, carvedCells }
}

const findPathAcrossWalls = (start: Cell, goal: Cell, gridSize: number): Cell[] | null => {
  const startKey = cellKey(start.row, start.col)
  const goalKey = cellKey(goal.row, goal.col)
  const queue: Cell[] = [start]
  const visited = new Set<string>([startKey])
  const parent = new Map<string, string | null>([[startKey, null]])

  while (queue.length > 0) {
    const current = queue.shift() as Cell
    const currentKey = cellKey(current.row, current.col)
    if (currentKey === goalKey) {
      const path: Cell[] = []
      let tracer: string | null = goalKey
      while (tracer) {
        path.unshift(parseKey(tracer))
        tracer = parent.get(tracer) ?? null
      }
      return path
    }

    for (const delta of neighborVectors) {
      const nextRow = current.row + delta.row
      const nextCol = current.col + delta.col
      if (!isInsideGrid(nextRow, nextCol, gridSize)) {
        continue
      }
      const nextKey = cellKey(nextRow, nextCol)
      if (visited.has(nextKey)) {
        continue
      }
      visited.add(nextKey)
      parent.set(nextKey, currentKey)
      queue.push({ row: nextRow, col: nextCol })
    }
  }

  return null
}

const formatTime = (seconds: number) => {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

const statusLabel: Record<GamePhase, string> = {
  idle: 'Awaiting the signal',
  countdown: 'Deep breaths...',
  running: 'Inside the maze',
  escaped: 'Lucy escaped',
  caught: 'The whisper won',
  timeup: 'Time loop snapped',
}

export default function App() {
  const [levelIndex, setLevelIndex] = useState(0)
  const levelConfig = LEVELS[levelIndex] ?? LEVELS[0]
  const levelArtifacts = useMemo(() => buildMapArtifacts(levelConfig.blueprint), [levelConfig])
  const { walkable, start, exit, heart, monster: monsterStart, gridSize, carvedCells } = levelArtifacts
  const startKey = cellKey(start.row, start.col)
  const exitKey = cellKey(exit.row, exit.col)
  const heartKey = cellKey(heart.row, heart.col)
  const pacing = useMemo(() => ({ ...MONSTER_PACING_DEFAULT, ...levelConfig.monsterPacing }), [levelConfig])

  const [phase, setPhase] = useState<GamePhase>('idle')
  const [paused, setPaused] = useState(false)
  const [lucy, setLucy] = useState<Cell>(start)
  const [monster, setMonster] = useState<Cell>(monsterStart)
  const [moves, setMoves] = useState(0)
  const [timer, setTimer] = useState(levelConfig.timer)
  const [wallTimer, setWallTimer] = useState(0)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [statusLog, setStatusLog] = useState<string[]>([])
  const [scoreboard, setScoreboard] = useState<ScoreEntry[]>([])

  const phaseRef = useRef<GamePhase>(phase)
  const lucyRef = useRef<Cell>(lucy)
  const monsterRef = useRef<Cell>(monster)
  const previousWallTimer = useRef(0)
  const holdIntervalRef = useRef<number | null>(null)
  const skipClickRef = useRef(false)

  const hasNextLevel = levelIndex < LEVELS.length - 1
  const wallLoose = wallTimer > 0
  const lucyKey = cellKey(lucy.row, lucy.col)
  const monsterDistance = Math.abs(lucy.row - monster.row) + Math.abs(lucy.col - monster.col)
  const canControl = phase === 'running' && !paused
  const canStart = ['idle', 'escaped', 'caught', 'timeup'].includes(phase)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    lucyRef.current = lucy
  }, [lucy])

  useEffect(() => {
    monsterRef.current = monster
  }, [monster])

  const pushLog = useCallback((entry: string) => {
    setStatusLog((prev) => [entry, ...prev].slice(0, 6))
  }, [])

  const applyLevelDefaults = useCallback(() => {
    setLucy(start)
    setMonster(monsterStart)
    setMoves(0)
    setTimer(levelConfig.timer)
    setWallTimer(0)
    setPaused(false)
    setCountdown(null)
  }, [start, monsterStart, levelConfig.timer])

  const resetState = useCallback(() => {
    applyLevelDefaults()
    setStatusLog([])
  }, [applyLevelDefaults])

  useEffect(() => {
    applyLevelDefaults()
    const entries = [`The maze reshapes into ${levelConfig.title}.`]
    if (carvedCells.length > 0) {
      entries.push('Stone grinds aside to open a fresh hallway.')
    }
    setStatusLog(entries)
    setPhase('idle')
  }, [applyLevelDefaults, levelConfig.title, carvedCells.length])

  const concludeRun = useCallback(
    (outcome: ScoreOutcome, logMessage: string) => {
      if (['escaped', 'caught', 'timeup'].includes(phaseRef.current)) {
        return
      }

      pushLog(logMessage)
      setPhase(outcome === 'Escaped' ? 'escaped' : outcome === 'Caught' ? 'caught' : 'timeup')
      setPaused(false)
      setScoreboard((prev) =>
        [
          {
            id: Date.now(),
            outcome,
            moves,
            timeRemaining: timer,
            timestamp: new Date().toLocaleTimeString(),
            level: levelConfig.title,
          },
          ...prev,
        ].slice(0, 6),
      )
    },
    [moves, timer, pushLog, levelConfig.title],
  )

  useWhisper({
    enabled: canControl,
    volume: clamp(monsterDistance / 10, 0.1, 0.8),
    pan: clamp((monster.col - lucy.col) / Math.max(1, gridSize - 1), -1, 1),
  })

  const monsterMutter = useMemo(() => {
    if (phase !== 'running') {
      return null
    }
    if (monsterDistance <= 1) {
      return 'Lucy... turn around.'
    }
    if (monsterDistance <= 3) {
      return 'You cannot outrun the maze.'
    }
    if (wallLoose) {
      return 'The wall is open? I am coming.'
    }
    return 'Keep walking. I will find you.'
  }, [phase, monsterDistance, wallLoose])

  useMonsterVoice({ line: monsterMutter, enabled: canControl })

  useEffect(() => {
    if (phase !== 'running' || paused) {
      return
    }
    const id = window.setInterval(() => {
      setTimer((prev) => Math.max(prev - 1, 0))
    }, 1000)
    return () => window.clearInterval(id)
  }, [phase, paused])

  useEffect(() => {
    if (phase !== 'running' || paused || wallTimer <= 0) {
      return
    }
    const id = window.setInterval(() => {
      setWallTimer((prev) => Math.max(prev - 1, 0))
    }, 1000)
    return () => window.clearInterval(id)
  }, [phase, paused, wallTimer])

  useEffect(() => {
    if (phase === 'running' && previousWallTimer.current > 0 && wallTimer === 0) {
      pushLog('The strange wall locks again.')
    }
    previousWallTimer.current = wallTimer
  }, [wallTimer, phase, pushLog])

  useEffect(() => {
    if (phase !== 'countdown' || countdown === null) {
      return
    }
    if (countdown === 0) {
      setPhase('running')
      setCountdown(null)
      pushLog('Lucy steps into the maze.')
      return
    }
    const id = window.setTimeout(() => {
      setCountdown((prev) => (prev ?? 1) - 1)
    }, 1000)
    return () => window.clearTimeout(id)
  }, [phase, countdown, pushLog])

  useEffect(() => {
    if (phase === 'running' && timer === 0) {
      concludeRun('Time', 'The maze snaps the loop shut around Lucy.')
    }
  }, [phase, timer, concludeRun])

  useEffect(() => {
    if (phase === 'running' && lucy.row === monster.row && lucy.col === monster.col) {
      concludeRun('Caught', 'The whisper finds Lucy and pulls her back.')
    }
  }, [phase, lucy, monster, concludeRun])

  useEffect(() => {
    if (phase !== 'running' || paused) {
      return
    }

    let timeoutId: number | null = null
    let cancelled = false

    const scheduleStep = () => {
      const distance =
        Math.abs(lucyRef.current.row - monsterRef.current.row) +
        Math.abs(lucyRef.current.col - monsterRef.current.col)
      const closenessPadding = Math.max(0, 4 - distance) * pacing.closeBuffer
      const wallBoost = wallLoose ? -200 : 0
      const randomDrift = Math.random() * pacing.randomBonus
      const delay = Math.max(pacing.minDelay, pacing.baseDelay + closenessPadding + randomDrift + wallBoost)

      timeoutId = window.setTimeout(() => {
        setMonster((current) => {
          const nextStep = getNextStep(current, lucyRef.current, wallLoose, walkable, exitKey, gridSize)
          if (!nextStep) {
            monsterRef.current = current
            return current
          }

          const nextDistance =
            Math.abs(nextStep.row - lucyRef.current.row) + Math.abs(nextStep.col - lucyRef.current.col)
          const shouldHesitate = nextDistance <= 1 && Math.random() < pacing.hesitationChance

          if (shouldHesitate) {
            monsterRef.current = current
            return current
          }

          monsterRef.current = nextStep
          return nextStep
        })

        if (!cancelled) {
          scheduleStep()
        }
      }, delay)
    }

    scheduleStep()

    return () => {
      cancelled = true
      if (timeoutId) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [phase, paused, wallLoose, pacing, walkable, exitKey, gridSize])

  useEffect(() => {
    if (phase !== 'running') {
      return
    }
    const id = window.setTimeout(() => {
      setMonster((current) => {
        const step = getNextStep(current, lucyRef.current, wallLoose, walkable, exitKey, gridSize)
        return step ?? current
      })
    }, 300)
    return () => window.clearTimeout(id)
  }, [lucy, phase, wallLoose, walkable, exitKey, gridSize])

  const handleStart = () => {
    if (phase === 'countdown' || phase === 'running') {
      return
    }
    resetState()
    setPhase('countdown')
    setCountdown(COUNTDOWN_START)
    pushLog('Lucy steadies her breathing for three beats.')
  }

  const handleHeartbeat = useCallback(() => {
    if (phase !== 'running' || paused) {
      return
    }
    if (lucyKey !== heartKey) {
      pushLog('Lucy presses cold stone. Nothing happens.')
      return
    }
    setWallTimer(levelConfig.wallDuration)
    pushLog('The maze-heart pulses. The strange wall loosens!')
  }, [phase, paused, lucyKey, heartKey, levelConfig.wallDuration, pushLog])

  const handleMove = useCallback(
    (direction: DirectionKey) => {
      if (phase !== 'running' || paused) {
        return
      }
      const delta = directionMap[direction].delta
      const nextRow = lucy.row + delta.row
      const nextCol = lucy.col + delta.col
      if (!canEnterCell(nextRow, nextCol, wallLoose, gridSize, walkable, exitKey)) {
        pushLog('Lucy brushes against stone.')
        return
      }
      const nextCell = { row: nextRow, col: nextCol }
      setLucy(nextCell)
      setMoves((prev) => prev + 1)
      if (cellKey(nextCell.row, nextCell.col) === exitKey && wallLoose) {
        concludeRun('Escaped', 'Lucy slips through the loosened wall.')
        return
      }
    },
    [phase, paused, lucy, wallLoose, gridSize, walkable, exitKey, pushLog, concludeRun],
  )

  const handleUnstick = useCallback(() => {
    if (phase !== 'running') {
      pushLog('Lucy is not inside the maze yet.')
      return
    }
    pushLog('Lucy slams the panic latch and snaps back to the entrance.')
    setLucy(start)
    setMonster(monsterStart)
  }, [phase, pushLog, start, monsterStart])

  const startControlHold = useCallback(
    (direction: DirectionKey) => {
      if (holdIntervalRef.current) {
        window.clearInterval(holdIntervalRef.current)
      }
      skipClickRef.current = true
      handleMove(direction)
      holdIntervalRef.current = window.setInterval(() => handleMove(direction), 220)
    },
    [handleMove],
  )

  const releaseControlHold = useCallback(() => {
    if (holdIntervalRef.current) {
      window.clearInterval(holdIntervalRef.current)
      holdIntervalRef.current = null
    }
    window.setTimeout(() => {
      skipClickRef.current = false
    }, 0)
  }, [])

  useEffect(() => {
    return () => {
      if (holdIntervalRef.current) {
        window.clearInterval(holdIntervalRef.current)
      }
    }
  }, [])

  const togglePause = useCallback(() => {
    if (phase !== 'running') {
      return
    }
    setPaused((prev) => {
      const next = !prev
      pushLog(next ? 'Lucy freezes, counting heartbeats...' : 'Lucy exhales and moves again.')
      return next
    })
  }, [phase, pushLog])

  useEffect(() => {
    if (!canControl) {
      releaseControlHold()
    }
  }, [canControl, releaseControlHold])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, direction: DirectionKey) => {
      if (!canControl) {
        return
      }
      event.preventDefault()
      startControlHold(direction)
    },
    [canControl, startControlHold],
  )

  const handleControlClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>, direction: DirectionKey) => {
      if (!canControl) {
        event.preventDefault()
        return
      }
      if (skipClickRef.current) {
        event.preventDefault()
        return
      }
      handleMove(direction)
    },
    [canControl, handleMove],
  )

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const lower = event.key.toLowerCase()
      if (lower === 'w' || event.key === 'ArrowUp') {
        event.preventDefault()
        handleMove('up')
      } else if (lower === 's' || event.key === 'ArrowDown') {
        event.preventDefault()
        handleMove('down')
      } else if (lower === 'a' || event.key === 'ArrowLeft') {
        event.preventDefault()
        handleMove('left')
      } else if (lower === 'd' || event.key === 'ArrowRight') {
        event.preventDefault()
        handleMove('right')
      } else if (event.key === ' ') {
        event.preventDefault()
        if (canStart) {
          handleStart()
        } else {
          handleHeartbeat()
        }
      } else if (event.key === 'Enter') {
        event.preventDefault()
        handleHeartbeat()
      } else if (lower === 'u') {
        event.preventDefault()
        handleUnstick()
      } else if (lower === 'p') {
        event.preventDefault()
        togglePause()
      }
    }

    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [handleMove, handleHeartbeat, handleStart, togglePause, handleUnstick, canStart])

  const handleReset = () => {
    resetState()
    setPhase('idle')
    pushLog('Lucy abandons this loop and starts over.')
  }

  const handleAdvanceLevel = () => {
    if (!hasNextLevel || phase !== 'escaped') {
      return
    }
    const nextIndex = levelIndex + 1
    const nextTitle = LEVELS[nextIndex].title
    pushLog(`The maze reconfigures into ${nextTitle}.`)
    setLevelIndex(nextIndex)
  }

  const lucyThought = useMemo(() => {
    if (phase === 'idle') {
      return 'The hallway smells like rain. The button waits.'
    }
    if (phase === 'countdown') {
      return `One more breath... ${countdown ?? ''}`
    }
    if (phase === 'escaped') {
      return hasNextLevel ? 'The maze shifts... there is more.' : 'Cold night air. She actually made it out.'
    }
    if (phase === 'caught') {
      return 'No. Not again. The time loop drags her back.'
    }
    if (phase === 'timeup') {
      return 'Time folded. Lucy wakes up at the entrance.'
    }
    if (monsterDistance <= 2) {
      return 'He is right behind me.'
    }
    if (wallLoose) {
      return 'The wall is loose. Don’t waste the opening.'
    }
    return 'Find the heart. Then find the strange wall.'
  }, [phase, countdown, hasNextLevel, monsterDistance, wallLoose])

  const canAdvance = phase === 'escaped' && hasNextLevel

  return (
    <div className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-center shadow-2xl shadow-fuchsia-900/40">
          <p className="text-xs tracking-[0.4em] text-fuchsia-400">L U C Y ' S&nbsp;&nbsp;R E C U R S I O N</p>
          <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Endless Maze Briefing</h1>
          <p className="text-sm text-slate-300">Press the maze-heart, loosen the strange wall, and listen for the whisper.</p>
          <p className="text-xs uppercase tracking-[0.3em] text-slate-500">Level {levelIndex + 1} • {levelConfig.title}</p>
        </header>

        <section className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="grid gap-3 text-center sm:grid-cols-5">
                <StatusChip label="Level" value={`${levelIndex + 1} / ${LEVELS.length}`} accent="text-amber-200" />
                <StatusChip label="Loop timer" value={formatTime(timer)} accent="text-lime-300" />
                <StatusChip label="Moves" value={moves.toString()} accent="text-sky-300" />
                <StatusChip label="Strange wall" value={wallLoose ? `${wallTimer}s loose` : 'Sealed'} accent={wallLoose ? 'text-amber-200' : 'text-slate-400'} />
                <StatusChip
                  label="State"
                  value={phase === 'countdown' && countdown !== null ? `${statusLabel[phase]} ${countdown}` : statusLabel[phase]}
                  accent="text-fuchsia-300"
                />
              </div>

              <div className="mt-5">
                <div
                  className="grid gap-1 rounded-xl border border-slate-800 bg-slate-950/60 p-2 shadow-inner shadow-slate-900"
                  style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                >
                  {levelConfig.blueprint.map((row, rowIndex) =>
                    row.split('').map((_char, colIndex) => {
                      const key = cellKey(rowIndex, colIndex)
                      const isWall = !walkable.has(key)
                      const isLucy = lucy.row === rowIndex && lucy.col === colIndex
                      const isMonster = monster.row === rowIndex && monster.col === colIndex
                      const isHeart = key === heartKey
                      const isExit = key === exitKey
                      const isStart = key === startKey

                      const cellClasses = [
                        'maze-cell',
                        isWall ? 'maze-cell--wall' : 'maze-cell--path',
                        isLucy ? 'maze-cell--lucy' : '',
                        isMonster ? 'maze-cell--monster' : '',
                        !isWall && isHeart ? 'maze-cell--heart' : '',
                        !isWall && isExit ? 'maze-cell--exit' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')

                      const ariaLabel = isWall
                        ? 'Stone wall'
                        : isLucy
                          ? 'Lucy'
                          : isMonster
                            ? 'Whisper'
                            : isHeart
                              ? 'Maze heart'
                              : isExit
                                ? wallLoose
                                  ? 'Unlocked wall'
                                  : 'Sealed wall'
                                : isStart
                                  ? 'Maze entrance'
                                  : 'Empty hallway'

                      return (
                        <div key={key} className={cellClasses} aria-label={ariaLabel}>
                          {isWall ? (
                            <span className="text-slate-600" aria-hidden="true">
                              ▓
                            </span>
                          ) : (
                            <div className="flex flex-col items-center text-base leading-none">
                              {isHeart && (
                                <span className="text-rose-300" aria-hidden="true">
                                  ❤
                                </span>
                              )}
                              {isExit && (
                                <span className={wallLoose ? 'text-lime-300' : 'text-slate-400'} aria-hidden="true">
                                  {wallLoose ? '⛓' : '⛔'}
                                </span>
                              )}
                              {isStart && !isLucy && (
                                <span className="text-cyan-300 text-xs" aria-hidden="true">
                                  S
                                </span>
                              )}
                              {isLucy && (
                                <span className="text-amber-200 text-xl drop-shadow" aria-hidden="true">
                                  🕯️
                                </span>
                              )}
                              {isMonster && (
                                <span className="text-indigo-200 text-xl drop-shadow" aria-hidden="true">
                                  🖤
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    }),
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-300">
                <p className="text-left text-xs uppercase tracking-widest text-slate-400">Lucy thinks: {lucyThought}</p>
                <div className="flex gap-2">
                  <button
                    onClick={handleStart}
                    disabled={!canStart}
                    className="rounded-lg border border-fuchsia-500 px-4 py-2 text-sm font-semibold tracking-wide text-fuchsia-100 transition hover:bg-fuchsia-600/20 disabled:opacity-40"
                  >
                    {canStart ? 'Step into the maze' : 'Run in progress'}
                  </button>
                  <button
                    onClick={handleAdvanceLevel}
                    disabled={!canAdvance}
                    className="rounded-lg border border-emerald-500 px-4 py-2 text-sm font-semibold tracking-wide text-emerald-100 transition hover:bg-emerald-600/20 disabled:opacity-30"
                  >
                    Next level
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="text-lg font-semibold text-white">Controls</h2>
              <p className="text-sm text-slate-400">WASD, arrow keys, or tap the pad. Press Space/Enter on the heart tile to pulse the maze.</p>

              <div className="mt-4 flex flex-wrap gap-6">
                <div className="mx-auto grid w-40 grid-cols-3 gap-2 text-xl">
                  <div />
                  <button
                    type="button"
                    className="control-btn"
                    aria-label="Move up"
                    disabled={!canControl}
                    onClick={(event) => handleControlClick(event, 'up')}
                    onPointerDown={(event) => handlePointerDown(event, 'up')}
                    onPointerUp={releaseControlHold}
                    onPointerLeave={releaseControlHold}
                    onPointerCancel={releaseControlHold}
                  >
                    {directionMap.up.icon}
                  </button>
                  <div />
                  <button
                    type="button"
                    className="control-btn"
                    aria-label="Move left"
                    disabled={!canControl}
                    onClick={(event) => handleControlClick(event, 'left')}
                    onPointerDown={(event) => handlePointerDown(event, 'left')}
                    onPointerUp={releaseControlHold}
                    onPointerLeave={releaseControlHold}
                    onPointerCancel={releaseControlHold}
                  >
                    {directionMap.left.icon}
                  </button>
                  <button
                    type="button"
                    className="control-btn"
                    aria-label="Move down"
                    disabled={!canControl}
                    onClick={(event) => handleControlClick(event, 'down')}
                    onPointerDown={(event) => handlePointerDown(event, 'down')}
                    onPointerUp={releaseControlHold}
                    onPointerLeave={releaseControlHold}
                    onPointerCancel={releaseControlHold}
                  >
                    {directionMap.down.icon}
                  </button>
                  <button
                    type="button"
                    className="control-btn"
                    aria-label="Move right"
                    disabled={!canControl}
                    onClick={(event) => handleControlClick(event, 'right')}
                    onPointerDown={(event) => handlePointerDown(event, 'right')}
                    onPointerUp={releaseControlHold}
                    onPointerLeave={releaseControlHold}
                    onPointerCancel={releaseControlHold}
                  >
                    {directionMap.right.icon}
                  </button>
                </div>

                <div className="flex flex-1 flex-col gap-3">
                  <button
                    onClick={handleHeartbeat}
                    className={`rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${
                      lucyKey === heartKey
                        ? 'border-rose-500 bg-rose-500/10 text-rose-100'
                        : 'border-slate-700 bg-slate-900/40 text-slate-200'
                    }`}
                  >
                    <span className="block text-xs uppercase tracking-widest text-slate-400">Maze-heart</span>
                    Pulse button
                  </button>
                  <div className="flex gap-3">
                    <button
                      onClick={togglePause}
                      disabled={phase !== 'running'}
                      className="flex-1 rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800/60 disabled:opacity-40"
                    >
                      {paused ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      onClick={handleReset}
                      className="flex-1 rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800/60"
                    >
                      Reset loop
                    </button>
                    <button
                      onClick={handleUnstick}
                      disabled={phase !== 'running'}
                      className="flex-1 rounded-lg border border-amber-600 px-3 py-2 text-sm font-semibold text-amber-100 transition hover:bg-amber-600/20 disabled:opacity-40"
                    >
                      Emergency shift (U)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside className="space-y-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="text-lg font-semibold text-white">Maze log</h2>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">
                {statusLog.length === 0 && <li className="text-slate-500">No echoes recorded yet.</li>}
                {statusLog.map((entry, index) => (
                  <li key={`${entry}-${index}`} className="rounded-lg bg-slate-950/40 px-3 py-2">
                    {entry}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="text-lg font-semibold text-white">Scoreboard</h2>
              <div className="mt-3 space-y-2 text-sm text-slate-300">
                {scoreboard.length === 0 && <p className="text-slate-500">No completed loops yet.</p>}
                {scoreboard.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2">
                    <div className="flex items-center justify-between text-xs uppercase tracking-widest text-slate-400">
                      <span>{entry.level}</span>
                      <span>{entry.outcome}</span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <div className="mt-1 flex justify-between text-sm">
                      <span>{entry.moves} moves</span>
                      <span>{formatTime(entry.timeRemaining)} left</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="text-lg font-semibold text-white">Instructions</h2>
              <p className="text-xs uppercase tracking-[0.3em] text-slate-500">{levelConfig.title}</p>
              <p className="mt-1 text-sm text-slate-400">{levelConfig.description}</p>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-300">
                <li>Hit "Step into the maze" to begin the countdown.</li>
                <li>Navigate with WASD, arrow keys, or the on-screen pad.</li>
                <li>Stand on the glowing heart tile (center) and pulse the maze-heart.</li>
                <li>The strange wall loosens for {levelConfig.wallDuration} seconds when the heart is pressed.</li>
                <li>Reach the wall before the whisper touches Lucy or time hits zero.</li>
                <li>Press U or tap "Emergency shift" if the maze boxes you in.</li>
              </ol>
              <div className="mt-4 space-y-1 text-xs text-slate-400">
                <p>🕯️ Lucy &nbsp; | &nbsp; 🖤 Whisper &nbsp; | &nbsp; ❤ Maze-heart</p>
                <p>{monsterMutter ?? 'The whisper is silent... for now.'}</p>
              </div>
            </div>
          </aside>
        </section>
      </div>
    </div>
  )
}

type StatusChipProps = {
  label: string
  value: string
  accent?: string
}

function StatusChip({ label, value, accent = 'text-white' }: StatusChipProps) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 shadow-inner shadow-black/40">
      <p className="text-xs uppercase tracking-widest text-slate-500">{label}</p>
      <p className={`text-lg font-semibold ${accent}`}>{value}</p>
    </div>
  )
}
