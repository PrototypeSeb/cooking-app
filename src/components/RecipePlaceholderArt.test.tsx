import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  recipeArtVariant,
  recipeInitial,
  recipeAccent,
  RecipePlaceholderArt,
  RecipeBlob,
} from './RecipePlaceholderArt'

describe('RecipePlaceholderArt helpers — resilience with missing/null titles', () => {
  it('recipeArtVariant handles undefined, null, and empty string without throwing', () => {
    expect(() => recipeArtVariant()).not.toThrow()
    expect(() => recipeArtVariant(null)).not.toThrow()
    expect(() => recipeArtVariant('')).not.toThrow()
    const variant = recipeArtVariant('Chicken Curry')
    expect(variant).toHaveProperty('tile')
    expect(variant).toHaveProperty('blob')
    expect(variant).toHaveProperty('ink')
    expect(variant).toHaveProperty('row')
  })

  it('recipeInitial extracts valid letter and falls back cleanly for blank/null inputs', () => {
    expect(recipeInitial('Chicken Curry')).toBe('C')
    expect(recipeInitial("'Nduja Pasta")).toBe('N')
    expect(recipeInitial('5-Spice Chicken')).toBe('S')
    expect(recipeInitial('')).toBe('?')
    expect(recipeInitial(null)).toBe('?')
    expect(recipeInitial(undefined)).toBe('?')
  })

  it('recipeAccent returns row color for null or valid title', () => {
    expect(typeof recipeAccent('Thai Curry')).toBe('string')
    expect(typeof recipeAccent(null)).toBe('string')
  })

  it('renders RecipePlaceholderArt and RecipeBlob without crashing on null/undefined title', () => {
    const { unmount } = render(
      <>
        <RecipePlaceholderArt title={''} cuisine={null} />
        <RecipeBlob title={null} />
      </>,
    )
    expect(screen.getAllByText('?')).toHaveLength(2)
    unmount()
  })
})
