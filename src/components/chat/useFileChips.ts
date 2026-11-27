import { useState } from 'react'

export function useFileChips<T extends { path: string }>() {
  const [chips, setChips] = useState<{ file: T; included: boolean }[]>([])

  const add = (file: T) => {
    setChips((prev) =>
      prev.some((item) => item.file.path === file.path)
        ? prev
        : [...prev, { file, included: true }],
    )
  }

  const remove = (path: string) => {
    setChips((prev) => prev.filter(({ file }) => file.path !== path))
  }

  const toggle = (path: string) => {
    setChips((prev) =>
      prev.map((chip) =>
        chip.file.path === path ? { ...chip, included: !chip.included } : chip,
      ),
    )
  }

  const togglePresence = (file: T) => {
    setChips((prev) =>
      prev.some((chip) => chip.file.path === file.path)
        ? prev.filter((chip) => chip.file.path !== file.path)
        : [...prev, { file, included: true }],
    )
  }

  return { chips, add, remove, toggle, togglePresence }
}
