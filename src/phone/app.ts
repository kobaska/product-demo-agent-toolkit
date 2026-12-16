const SCHEME = 'ios:'

export const isPhone = (app: string): boolean => app.startsWith(SCHEME)

// ios://com.acme.app, and which simulator if not the one that's booted: ?device=iPhone 17 Pro.
export function phoneApp(app: string): { bundle: string; device?: string } {
  const bundle = /^ios:(?:\/\/)?([\w.-]+)/.exec(app)?.[1]
  if (!bundle)
    throw new Error(
      `"${app}" isn't an iPhone app. Name it by its bundle id, like ios://com.acme.app.`,
    )
  const device = new URL(app).searchParams.get('device')
  return { bundle, ...(device ? { device } : {}) }
}
