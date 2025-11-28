import { useEffect, useRef } from 'react'

type WhisperOptions = {
  enabled: boolean
  volume: number
  pan: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

export function useWhisper({ enabled, volume, pan }: WhisperOptions) {
  const contextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<AudioBufferSourceNode | null>(null)
  const gainRef = useRef<GainNode | null>(null)
  const panRef = useRef<StereoPannerNode | null>(null)
  const filterRef = useRef<BiquadFilterNode | null>(null)
  const bufferRef = useRef<AudioBuffer | null>(null)

  useEffect(() => {
    const context = contextRef.current
    if (!context || !gainRef.current) return
    gainRef.current.gain.setTargetAtTime(clamp(volume, 0, 0.8), context.currentTime, 0.3)
  }, [volume])

  useEffect(() => {
    const context = contextRef.current
    if (!context || !panRef.current) return
    panRef.current.pan.setTargetAtTime(clamp(pan, -1, 1), context.currentTime, 0.2)
  }, [pan])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    if (!enabled) {
      if (sourceRef.current) {
        try {
          sourceRef.current.stop()
        } catch (error) {
          // whisper already stopped
        }
        sourceRef.current.disconnect()
        sourceRef.current = null
      }
      if (contextRef.current) {
        contextRef.current.suspend().catch(() => undefined)
      }
      return
    }

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) {
      return
    }

    const context = contextRef.current ?? new AudioCtx()
    contextRef.current = context
    context.resume().catch(() => undefined)

    if (!bufferRef.current) {
      const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < data.length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * 0.3
      }
      bufferRef.current = buffer
    }

    const source = context.createBufferSource()
    source.buffer = bufferRef.current
    source.loop = true

    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 420
    filter.Q.value = 0.9

    const gain = context.createGain()
    gain.gain.value = clamp(volume, 0, 0.8)

    const panner = context.createStereoPanner()
    panner.pan.value = clamp(pan, -1, 1)

    source.connect(filter).connect(gain).connect(panner).connect(context.destination)
    source.start()

    sourceRef.current = source
    gainRef.current = gain
    panRef.current = panner
    filterRef.current = filter

    return () => {
      try {
        source.stop()
      } catch {
        // already stopped
      }
      source.disconnect()
      sourceRef.current = null
    }
  }, [enabled])

  useEffect(() => {
    return () => {
      if (sourceRef.current) {
        try {
          sourceRef.current.stop()
        } catch {
          // noop
        }
        sourceRef.current.disconnect()
      }
      if (contextRef.current) {
        contextRef.current.close().catch(() => undefined)
      }
      filterRef.current = null
    }
  }, [])
}
