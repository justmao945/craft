import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'

declare global {
  interface Window {
    /** `adoptStorageFrom`: the storage namespace of the Square copy a Gift was developed from. */
    CRAFT_CONTEXT?: { giftId: string; environment: 'draft' | 'release'; adoptStorageFrom?: string }
  }
}

const context: NonNullable<Window['CRAFT_CONTEXT']> = window.CRAFT_CONTEXT ?? { giftId: 'unknown', environment: 'draft' }

const key = (name: string) => `craft:${context.giftId}:${context.environment}:${name}`

// A Gift developed from a Square work starts with the data entered in the Square copy. The copy
// is made once per Gift, before it runs, so what the Gift removes afterwards stays removed.
const ADOPTED = key('__craftAdopted')
if (context.environment === 'release' && context.adoptStorageFrom && localStorage.getItem(ADOPTED) === null) {
  const from = `craft:${context.adoptStorageFrom}:release:`
  for (const stored of Object.keys(localStorage)) {
    if (stored.startsWith(from)) localStorage.setItem(key(stored.slice(from.length)), localStorage.getItem(stored) ?? 'null')
  }
  localStorage.setItem(ADOPTED, '1')
}

const storage = {
  async get<T>(name: string, fallback: T): Promise<T> {
    const value = localStorage.getItem(key(name))
    if (value === null) return fallback
    try {
      return JSON.parse(value) as T
    } catch {
      return fallback
    }
  },
  async set<T>(name: string, value: T): Promise<void> {
    localStorage.setItem(key(name), JSON.stringify(value))
  },
  async remove(name: string): Promise<void> {
    localStorage.removeItem(key(name))
  },
}

const craftRuntime = {
  React,
  createRootModule: { createRoot },
  jsxRuntime: { Fragment, jsx, jsxs },
  sdk: { storage },
}

window.CraftRuntime = craftRuntime

declare global {
  interface Window {
    CraftRuntime: typeof craftRuntime
  }
}
