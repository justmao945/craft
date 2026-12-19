interface AppDevelopmentBundle {
  guide: string
  sdk: string
}

let pending: Promise<string> | undefined

/** Loads the bundled mini-App contract once; the development runtime injects it before model work. */
export function loadAppDevelopmentGuide(): Promise<string> {
  if (!pending) {
    pending = fetch('app-development/bundle.json').then(async (response) => {
      if (!response.ok) throw new Error(`Could not load App development guide (${response.status})`)
      const bundle = await response.json() as AppDevelopmentBundle
      return `<app_development_guide>\n${bundle.guide}\n\n<craft_sdk_types>\n${bundle.sdk}\n</craft_sdk_types>\n</app_development_guide>`
    }).catch((error) => {
      pending = undefined
      throw error
    })
  }
  return pending
}
