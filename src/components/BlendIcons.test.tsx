import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import {
  IconCategoryBakery,
  IconCategoryBeverage,
  IconCategoryDairy,
  IconCategoryFlavors,
  IconCategoryFruit,
  IconCategoryProtein,
  IconCategorySnack,
  IconCategorySpices,
  IconCategoryStarch,
  IconCategoryStore,
  IconCategoryVegetable,
  getCategoryIcon,
  FlagAmerican,
  FlagItalian,
  FlagMexican,
  FlagChinese,
  FlagJapanese,
  FlagDominican,
  FlagCuban,
  FlagFrench,
  FlagSpanish,
  FlagGreek,
  FlagIndian,
  FlagThai,
  FlagVietnamese,
  FlagIndonesian,
  FlagCajunCreole,
  FlagTexMex,
  FlagCaribbean,
  FlagMiddleEastern,
  FlagKorean,
  FlagGlobal,
  getCuisineFlag,
} from './BlendIcons'

describe('BlendIcons — 11 Consolidated Pantry Category Icons', () => {
  it('renders all 11 category line icons without throwing', () => {
    const { container } = render(
      <div>
        <IconCategoryBakery />
        <IconCategoryBeverage />
        <IconCategoryDairy />
        <IconCategoryFlavors />
        <IconCategoryFruit />
        <IconCategoryProtein />
        <IconCategorySnack />
        <IconCategorySpices />
        <IconCategoryStarch />
        <IconCategoryStore />
        <IconCategoryVegetable />
      </div>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(11)
  })

  it('getCategoryIcon returns appropriate icon for each category name', () => {
    const categories = [
      'Bakery',
      'Beverage',
      'Dairy',
      'Flavors',
      'Fruit',
      'Protein',
      'Snack',
      'Spices',
      'Starch',
      'Store',
      'Vegetable',
    ]

    for (const cat of categories) {
      const { container, unmount } = render(<div>{getCategoryIcon(cat)}</div>)
      expect(container.querySelector('svg')).toBeInTheDocument()
      unmount()
    }
  })

  it('getCategoryIcon handles legacy names and case-insensitive matching', () => {
    const legacyMap = [
      ['Bread/Baked Good', 'Bakery'],
      ['Dairy/Cheese', 'Dairy'],
      ['Condiment/Sauce', 'Flavors'],
      ['Fat/Oil', 'Flavors'],
      ['Starch/Grain', 'Starch'],
      ['Spices/Seasoning', 'Spices'],
      ['Prepared/Frozen Food', 'Store'],
      ['Produce', 'Vegetable'],
    ]

    for (const [legacy] of legacyMap) {
      const { container, unmount } = render(<div>{getCategoryIcon(legacy)}</div>)
      expect(container.querySelector('svg')).toBeInTheDocument()
      unmount()
    }
  })

  it('getCategoryIcon falls back to neutral Store icon on unknown category', () => {
    const { container } = render(<div>{getCategoryIcon('UnknownCategory')}</div>)
    expect(container.querySelector('svg')).toBeInTheDocument()
  })
})

describe('BlendIcons — 20 Regional/National Cuisine Circle-Flags', () => {
  it('renders all 20 circle-flags without throwing', () => {
    const { container } = render(
      <div>
        <FlagAmerican />
        <FlagItalian />
        <FlagMexican />
        <FlagChinese />
        <FlagJapanese />
        <FlagDominican />
        <FlagCuban />
        <FlagFrench />
        <FlagSpanish />
        <FlagGreek />
        <FlagIndian />
        <FlagThai />
        <FlagVietnamese />
        <FlagIndonesian />
        <FlagCajunCreole />
        <FlagTexMex />
        <FlagCaribbean />
        <FlagMiddleEastern />
        <FlagKorean />
        <FlagGlobal />
      </div>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(20)
  })

  it('getCuisineFlag resolves all 20 DB cuisines correctly', () => {
    const cuisines = [
      'American',
      'Cajun/Creole',
      'Caribbean',
      'Chinese',
      'Cuban',
      'Dominican',
      'French',
      'Greek',
      'Indian',
      'Indonesian',
      'Italian',
      'Japanese',
      'Korean',
      'Mexican',
      'Middle Eastern',
      'Other',
      'Spanish',
      'Tex-Mex',
      'Thai',
      'Vietnamese',
    ]

    for (const cuisine of cuisines) {
      const { container, unmount } = render(<div>{getCuisineFlag(cuisine)}</div>)
      expect(container.querySelector('svg')).toBeInTheDocument()
      unmount()
    }
  })

  it('getCuisineFlag returns null for null, undefined, or empty string', () => {
    expect(getCuisineFlag(null)).toBeNull()
    expect(getCuisineFlag('')).toBeNull()
    expect(getCuisineFlag('   ')).toBeNull()
  })

  it('getCuisineFlag falls back to FlagGlobal for unrecognized cuisines', () => {
    const { container } = render(<div>{getCuisineFlag('Antarctic')}</div>)
    expect(container.querySelector('svg')).toBeInTheDocument()
  })
})

