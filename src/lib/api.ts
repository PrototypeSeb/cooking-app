/**
 * Typed fetch wrappers for the Worker API (workers/api/src/routes/*).
 * Same-origin, cookie-based session — no base URL, no auth header
 * plumbing (see workers/api/src/auth.ts for why).
 */

export interface RecipeSummary {
  id: number
  slug: string
  title: string
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  prepTimeMinutes: number | null
  servings: number
  attributes: string[]
  equipment: string[]
  origin: string | null
  recipeVerified: boolean
  isComponent: boolean
  createdAt: string
  timesCooked: number
  hasRecipe: boolean
  heroImageKey: string | null
  ingredientSearchBlob: string
}

export interface RecipeIngredientView {
  name: string
  amount: number | null
  unit: string | null
  prepNote: string | null
  group: string | null
  isOptional: boolean
}

export interface RecipeStepView {
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  station: string | null
}

export interface RecipeComponentView {
  slug: string
  title: string
  isRequired: boolean
  heroImageKey: string | null
}

export interface RecipeDetail extends RecipeSummary {
  notes: string | null
  sourceCitation: string | null
  sourceUrl: string | null
  ingredients: RecipeIngredientView[]
  steps: RecipeStepView[]
  components: RecipeComponentView[]
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized')
    this.name = 'UnauthorizedError'
  }
}

async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init)
  if (res.status === 401) throw new UnauthorizedError()
  return res
}

export async function checkSession(): Promise<boolean> {
  const res = await fetch('/api/session')
  if (!res.ok) return false
  const body = (await res.json()) as { authenticated: boolean }
  return body.authenticated
}

export async function submitPasscode(passcode: string): Promise<boolean> {
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  })
  return res.ok
}

export async function fetchRecipes(): Promise<RecipeSummary[]> {
  const res = await apiFetch('/api/recipes')
  if (!res.ok) throw new Error(`Failed to load recipes: ${res.status}`)
  return res.json()
}

export async function fetchRecipeDetail(slug: string): Promise<RecipeDetail | null> {
  const res = await apiFetch(`/api/recipes/${encodeURIComponent(slug)}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Failed to load recipe: ${res.status}`)
  return res.json()
}

export function imageUrl(heroImageKey: string, variant: 'thumb' | 'card' | 'full'): string {
  const pageId = heroImageKey.replace(/^recipes\//, '')
  return `/images/${pageId}/${variant}`
}
