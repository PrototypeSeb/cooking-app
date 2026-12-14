import { describe, expect, it } from 'vitest'
import { canonicalIngredientKey } from './ingredients'
import {
  areCulinarySynonyms,
  CULINARY_SYNONYM_GROUPS,
  expandSynonymTerms,
  getSynonymGroup,
  getSynonymGroupId,
  matchesIngredientSearchWithSynonyms,
} from './culinary-synonyms'

describe('CULINARY_SYNONYM_GROUPS — lexicon integrity', () => {
  it('contains zero self-contradictions (disjoint canonical terms across groups, >=2 terms per group)', () => {
    const seen = new Map<string, number>()
    let totalTerms = 0

    CULINARY_SYNONYM_GROUPS.forEach((group, groupIdx) => {
      const canonicalInGroup = new Set<string>()
      for (const raw of group) {
        const key = canonicalIngredientKey(raw)
        expect(key.length).toBeGreaterThan(0)
        expect(canonicalInGroup.has(key)).toBe(false)
        canonicalInGroup.add(key)

        const prevGroup = seen.get(key)
        expect(prevGroup, `Term "${key}" duplicated in groups ${prevGroup} and ${groupIdx}`).toBeUndefined()
        seen.set(key, groupIdx)
        totalTerms += 1
      }
      expect(canonicalInGroup.size).toBeGreaterThanOrEqual(2)
    })

    expect(totalTerms).toBeGreaterThanOrEqual(300)
  })
})

describe('areCulinarySynonyms & getSynonymGroup — positive matches', () => {
  it.each([
    ['Green Onion', 'Scallions'],
    ['scallion', 'spring onion'],
    ['Cilantro', 'Fresh Coriander'],
    ['Chickpeas', 'Garbanzo Beans'],
    ['Bell Pepper', 'Capsicum'],
    ['Bell Pepper', 'Sweet Pepper'],
    ['Powdered Sugar', "Confectioners' Sugar"],
    ['Powdered Sugar', 'Icing Sugar'],
    ['Heavy Cream', 'Heavy Whipping Cream'],
    ['Arugula', 'Rocket'],
    ['Zucchini', 'Courgette'],
    ['Eggplant', 'Aubergine'],
    ['Baking Soda', 'Bicarbonate of Soda'],
    ['Cornstarch', 'Cornflour'],
    ['Soy Sauce', 'Shoyu'],
    ['Bok Choy', 'Pak Choi'],
    ['Roma Tomato', 'Plum Tomato'],
    ['Tomato (Roma)', 'Plum Tomato'],
    ['Jalapeño', 'Jalapeno Pepper'],
    ['Annatto Powder (Bija)', 'Powdered Annatto'],
    ['Yuca (Cassava)', 'Cassava'],
    ['Culantro (Recao)', 'Recao'],
    ['Black Vinegar', 'Chinkiang'],
    ['Katsuobushi (Bonito Flakes)', 'Bonito Flakes'],
    ['Kecap Manis (Sweet Soy Sauce)', 'Sweet Soy Sauce'],
    ['Basil (Fresh)', 'Sweet Basil'],
    ['White Pepper (Ground)', 'Ground White Pepper'],
    ['Granulated Sugar', 'Caster Sugar'],
    ['Extra Virgin Olive Oil', 'EVOO'],
  ])('treats %s and %s as culinary synonyms', (a, b) => {
    expect(areCulinarySynonyms(a, b)).toBe(true)
    expect(areCulinarySynonyms(b, a)).toBe(true)
    expect(getSynonymGroup(a)).not.toBeNull()
    expect(getSynonymGroupId(a)).toBe(getSynonymGroupId(b))
  })
})

describe('areCulinarySynonyms — strict precision (non-synonyms)', () => {
  it.each([
    ['Black Pepper', 'Bell Pepper'],
    ['Red Onion', 'Green Onion'],
    ['White Vinegar', 'Rice Vinegar'],
    ['Chicken Breast', 'Chicken Thigh'],
    ['Heavy Cream', 'Sour Cream'],
    ['Cilantro', 'Culantro'],
    ['Cilantro', 'Culantro (Recao)'],
    ['Cilantro', 'Ground Coriander'],
    ['Basil (Fresh)', 'Thai Basil'],
    ['Soy Sauce', 'Dark Soy Sauce'],
    ['Sesame Oil', 'Toasted Sesame Oil'],
    ['Tomato (Big)', 'Tomato (Roma)'],
    ['Strawberries', 'Strawberries (Frozen)'],
    ['Ajíes Gustosos (Sweet Peppers)', 'Bell Pepper'],
    ['Tahini', 'Chinese Sesame Paste'],
    ['Bread Crumbs', 'Panko Breadcrumbs'],
    ['Cornstarch', 'Cornmeal'],
    ['Baking Soda', 'Baking Powder'],
    ['Red Pepper Flake', 'Gochugaru'],
    ['Garlic', 'Garlic Powder'],
    ['Ground Cumin', 'Cumin Seed'],
    ['Cinnamon (Dried)', 'Cinnamon Stick'],
  ])('never conflates %s with %s', (a, b) => {
    expect(areCulinarySynonyms(a, b)).toBe(false)
    expect(areCulinarySynonyms(b, a)).toBe(false)
  })
})

describe('expandSynonymTerms & matchesIngredientSearchWithSynonyms', () => {
  const greenOnion = { name: 'Green Onion', aliases: [] }
  const bellPepper = { name: 'Bell Pepper', aliases: [] }
  const chickpeas = { name: 'Chickpeas', aliases: [] }
  const scallion = { name: 'Scallion', aliases: [] }

  it('expands exact synonym terms and supports >=3 char prefix expansion', () => {
    expect(expandSynonymTerms('scallions')).toEqual(expect.arrayContaining(['scallion', 'green onion', 'spring onion']))
    expect(expandSynonymTerms('scalli')).toEqual(expect.arrayContaining(['scallion', 'green onion']))
  })

  it('matches "scallions" to Green Onion and "green onion" to Scallion bidirectionally', () => {
    expect(matchesIngredientSearchWithSynonyms(greenOnion, 'scallions').matched).toBe(true)
    expect(matchesIngredientSearchWithSynonyms(greenOnion, 'scalli').matched).toBe(true)
    expect(matchesIngredientSearchWithSynonyms(scallion, 'green onion').matched).toBe(true)
    expect(matchesIngredientSearchWithSynonyms(chickpeas, 'garbanzo').matched).toBe(true)
  })

  it('ranks primary name match above synonym match', () => {
    const primaryScore = matchesIngredientSearchWithSynonyms(scallion, 'scallion').score
    const synScore = matchesIngredientSearchWithSynonyms(greenOnion, 'scallion').score
    expect(primaryScore).toBeGreaterThan(synScore)
  })

  it('does not match "black pepper" to Bell Pepper', () => {
    expect(matchesIngredientSearchWithSynonyms(bellPepper, 'black pepper').matched).toBe(false)
  })
})
