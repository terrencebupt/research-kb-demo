// Keep canonical citation and route IDs independent from the deployment URL.
export const isPages = import.meta.env?.MODE === 'pages'
export const assetPath = (path: string) =>
  isPages && path.startsWith('/') ? import.meta.env.BASE_URL + path.slice(1) : path
export const appPath = (path: string) =>
  isPages && path.startsWith('/') ? import.meta.env.BASE_URL + '#' + path : path
