import { useEffect, useRef } from "react"

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  phase: number
  speed: number
}

interface MoleculeCanvasProps {
  className?: string
}

const PARTICLE_COUNT = 22
const LINK_DISTANCE = 155

function createParticles(width: number, height: number): Particle[] {
  const particles: Particle[] = []
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    // Distribute particles gracefully across the canvas, favoring top & bottom bands
    const inTopBand = i < Math.ceil(PARTICLE_COUNT * 0.55)
    const yBand = inTopBand
      ? (0.06 + Math.random() * 0.34) * height
      : (0.64 + Math.random() * 0.32) * height
    const angle = Math.random() * Math.PI * 2
    const speed = 0.16 + Math.random() * 0.22
    particles.push({
      x: Math.random() * width,
      y: yBand,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 1.8 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      speed: 0.015 + Math.random() * 0.015,
    })
  }
  return particles
}

export function MoleculeCanvas({ className }: MoleculeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

    let width = canvas.clientWidth || 600
    let height = canvas.clientHeight || 760
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    const particles = createParticles(width, height)
    let rafId = 0

    const resize = () => {
      const nextWidth = canvas.clientWidth || 600
      const nextHeight = canvas.clientHeight || 760
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(nextWidth * dpr)
      canvas.height = Math.round(nextHeight * dpr)
      if (Math.abs(nextWidth - width) > 20 || Math.abs(nextHeight - height) > 20) {
        const scaleX = nextWidth / Math.max(1, width)
        const scaleY = nextHeight / Math.max(1, height)
        for (const p of particles) {
          p.x *= scaleX
          p.y *= scaleY
        }
      }
      width = nextWidth
      height = nextHeight
    }

    resize()

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
    observer?.observe(canvas)

    const drawFrame = (animate: boolean) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      if (animate) {
        for (const p of particles) {
          p.x += p.vx
          p.y += p.vy
          p.phase += p.speed

          if (p.x < 18) {
            p.x = 18
            p.vx = Math.abs(p.vx)
          } else if (p.x > width - 18) {
            p.x = width - 18
            p.vx = -Math.abs(p.vx)
          }
          if (p.y < 18) {
            p.y = 18
            p.vy = Math.abs(p.vy)
          } else if (p.y > height - 18) {
            p.y = height - 18
            p.vy = -Math.abs(p.vy)
          }
        }
      }

      // Draw dynamic bonds between nearby particles
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i]!
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j]!
          const dx = b.x - a.x
          const dy = b.y - a.y
          const dist = Math.hypot(dx, dy)
          if (dist >= LINK_DISTANCE) continue

          const strength = 1 - dist / LINK_DISTANCE
          const alpha = strength * strength * 0.48
          const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
          grad.addColorStop(0, `rgba(147, 197, 253, ${alpha * 0.85})`)
          grad.addColorStop(0.5, `rgba(127, 232, 255, ${alpha})`)
          grad.addColorStop(1, `rgba(147, 197, 253, ${alpha * 0.85})`)
          ctx.strokeStyle = grad
          ctx.lineWidth = 0.8 + strength * 0.7
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }

      // Draw glowing nodes
      for (const p of particles) {
        const pulse = 0.85 + 0.15 * Math.sin(p.phase)
        const glowRadius = p.radius * 4.8 * pulse

        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowRadius)
        glow.addColorStop(0, "rgba(255, 255, 255, 0.95)")
        glow.addColorStop(0.28, "rgba(127, 232, 255, 0.65)")
        glow.addColorStop(1, "rgba(56, 189, 248, 0)")

        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.arc(p.x, p.y, glowRadius, 0, Math.PI * 2)
        ctx.fill()

        ctx.fillStyle = "#ffffff"
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.radius * (0.9 + 0.1 * pulse), 0, Math.PI * 2)
        ctx.fill()
      }
    }

    if (reducedMotion) {
      drawFrame(false)
      return () => observer?.disconnect()
    }

    const tick = () => {
      drawFrame(true)
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      observer?.disconnect()
    }
  }, [])

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />
}
