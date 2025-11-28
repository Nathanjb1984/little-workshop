import { useEffect, useRef } from 'react'

type MonsterVoiceOptions = {
  line: string | null
  enabled: boolean
}

export function useMonsterVoice({ line, enabled }: MonsterVoiceOptions) {
  const lastLineRef = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !line) {
      return
    }

    const synthesis = window.speechSynthesis
    if (!synthesis) return

    if (lastLineRef.current === line && synthesis.speaking) {
      return
    }

    lastLineRef.current = line

    const speak = () => {
      synthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(line)
      utterance.pitch = 0.4
      utterance.rate = 0.78
      utterance.volume = 0.75
      utterance.lang = 'en-US'
      const voices = synthesis.getVoices()
      const whisperVoice = voices.find((voice) => /aria|zira|whisper/i.test(voice.name))
      if (whisperVoice) {
        utterance.voice = whisperVoice
      }
      synthesis.speak(utterance)
    }

    if (synthesis.getVoices().length === 0) {
      synthesis.onvoiceschanged = () => speak()
    } else {
      speak()
    }

    return () => {
      synthesis.onvoiceschanged = null
    }
  }, [enabled, line])
}
