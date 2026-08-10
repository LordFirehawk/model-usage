"use client"

import * as React from "react"
import { Progress as ProgressPrimitive } from "@base-ui/react/progress"

import { cn } from "@/lib/utils"

const ProgressContext = React.createContext<{ value?: number | null }>({})

function Progress({
  className,
  children,
  value,
  ...props
}: ProgressPrimitive.Root.Props) {
  return (
    <ProgressContext.Provider value={{ value }}>
      <ProgressPrimitive.Root
        value={value}
        data-slot="progress"
        className={cn("flex flex-wrap gap-3", className)}
        {...props}
      >
        {children}
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </ProgressPrimitive.Root>
    </ProgressContext.Provider>
  )
}

function ProgressTrack({ className, ...props }: ProgressPrimitive.Track.Props) {
  return (
    <ProgressPrimitive.Track
      className={cn(
        "relative flex h-1.5 w-full items-center overflow-hidden rounded-full bg-muted/70",
        className
      )}
      data-slot="progress-track"
      {...props}
    />
  )
}

function ProgressIndicator({
  className,
  style,
  ...props
}: ProgressPrimitive.Indicator.Props) {
  const { value } = React.useContext(ProgressContext)
  const numericValue = typeof value === "number" ? value : undefined

  let glowClass = ""
  if (numericValue !== undefined) {
    if (numericValue >= 80) {
      glowClass = "shadow-[0_0_8px_rgba(59,130,246,0.4)]"
    } else if (numericValue >= 60) {
      glowClass = "shadow-[0_0_8px_rgba(16,185,129,0.35)]"
    } else if (numericValue >= 40) {
      glowClass = "shadow-[0_0_8px_rgba(234,179,8,0.35)]"
    } else if (numericValue >= 20) {
      glowClass = "shadow-[0_0_8px_rgba(249,115,22,0.35)]"
    } else {
      glowClass = "shadow-[0_0_8px_rgba(239,68,68,0.45)]"
    }
  }

  return (
    <ProgressPrimitive.Indicator
      data-slot="progress-indicator"
      className={cn(
        "h-full rounded-full transition-all duration-300",
        numericValue === undefined && "bg-primary",
        glowClass,
        className
      )}
      style={{
        background:
          numericValue !== undefined
            ? "linear-gradient(to right, #ef4444 0%, #ef4444 18%, #f97316 22%, #f97316 38%, #eab308 42%, #eab308 58%, #10b981 62%, #10b981 78%, #3b82f6 82%, #3b82f6 100%)"
            : undefined,
        backgroundSize:
          numericValue !== undefined
            ? `calc(10000% / ${Math.max(1, numericValue)}) 100%`
            : undefined,
        ...style,
      }}
      {...props}
    />
  )
}

function ProgressLabel({ className, ...props }: ProgressPrimitive.Label.Props) {
  return (
    <ProgressPrimitive.Label
      className={cn("text-sm font-medium", className)}
      data-slot="progress-label"
      {...props}
    />
  )
}

function ProgressValue({ className, ...props }: ProgressPrimitive.Value.Props) {
  return (
    <ProgressPrimitive.Value
      className={cn(
        "ml-auto text-sm text-muted-foreground tabular-nums",
        className
      )}
      data-slot="progress-value"
      {...props}
    />
  )
}

export {
  Progress,
  ProgressTrack,
  ProgressIndicator,
  ProgressLabel,
  ProgressValue,
}

