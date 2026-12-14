import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AddRecipe } from './AddRecipe'
import * as api from '../lib/api'
import * as photo from '../lib/photo'

vi.mock('../router', () => ({ navigate: vi.fn() }))

function preview(over: Partial<api.ImportPreview> = {}): api.ImportPreview {
  return {
    draft: { title: 'Garlic Noodles', sourceUrl: 'https://example.com/r', servings: 4, cookTimeMinutes: 25, prepTimeMinutes: null, imageUrl: null, notes: null },
    cookTimeSource: 'imported',
    lines: [],
    steps: [],
    needsTimelineEnrichment: false,
    unresolvedCount: 0,
    warnings: [],
    ...over,
  }
}

function line(over: Partial<api.ImportLine> = {}): api.ImportLine {
  return {
    raw: '2 cups white onion',
    amount: 2,
    unit: 'cup',
    descriptor: 'white onion',
    prepNote: null,
    ingredientId: 1,
    ingredientName: 'White Onion',
    confidence: 'exact',
    suggestions: [],
    suggestedAllergens: [],
    existingAllergens: [],
    ...over,
  }
}


function step(over: Partial<api.ImportStep> = {}): api.ImportStep {
  return {
    stepNumber: 1,
    text: 'Do step.',
    durationMinutes: null,
    isPassive: false,
    dependsOnSteps: [],
    station: 'stove',
    durationInferred: false,
    partLabel: null,
    ...over,
  }
}

const noop = () => {}

beforeEach(() => {
  vi.restoreAllMocks()
})

async function importUrl() {
  fireEvent.change(screen.getByPlaceholderText('https://…'), { target: { value: 'https://example.com/r' } })
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
}

describe('AddRecipe — importing', () => {
  it('shows the confirmation screen with the scraped title prefilled', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(preview({ lines: [line()] }))
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    expect(await screen.findByDisplayValue('Garlic Noodles')).toBeInTheDocument()
    expect(screen.getByDisplayValue('4')).toBeInTheDocument()
  })

  /**
   * §6.8/R4 make paste a first-class fallback. A site without readable
   * recipe data is an expected outcome, not a dead end — this is the whole
   * reason the server returns a distinct `no_recipe_found` reason.
   */
  it('hands the user to paste-text when a page has no readable recipe', async () => {
    vi.spyOn(api, 'importFromUrl').mockRejectedValue(new api.ImportError('No recipe found there.', 'no_recipe_found'))
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    expect(await screen.findByText(/Ingredients — one per line/i)).toBeInTheDocument()
  })

  it('stays put and explains itself on any other import failure', async () => {
    vi.spyOn(api, 'importFromUrl').mockRejectedValue(new api.ImportError('That site returned an error (403).', 'http_error'))
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    expect(await screen.findByText(/returned an error/)).toBeInTheDocument()
    expect(screen.queryByText(/Ingredients — one per line/i)).not.toBeInTheDocument()
  })

  it('says so honestly when offline rather than looking broken', async () => {
    vi.spyOn(api, 'importFromUrl').mockRejectedValue(new api.OfflineError())
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    expect(await screen.findByText(/needs a connection/i)).toBeInTheDocument()
  })

  it('escalates a 401 rather than swallowing it', async () => {
    const onUnauthorized = vi.fn()
    vi.spyOn(api, 'importFromUrl').mockRejectedValue(new api.UnauthorizedError())
    render(<AddRecipe onUnauthorized={onUnauthorized} />)
    await importUrl()
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled())
  })
})

describe('AddRecipe — the confirmation screen', () => {
  it('never shows the raw confidence enum (hide the machinery)', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({ lines: [line(), line({ raw: '1 tbsp gochujang', descriptor: 'gochujang', ingredientId: null, ingredientName: null, confidence: 'none' })] }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    await screen.findByDisplayValue('Garlic Noodles')
    for (const word of ['exact', 'alias', 'contained', 'ambiguous', 'confidence']) {
      expect(screen.queryByText(new RegExp(word, 'i'))).not.toBeInTheDocument()
    }
  })

  /** D6 is the household's one absolute rule; this warning must be impossible to miss. */
  it('renders the peanut warning prominently', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({ warnings: ['Contains peanuts (peanut butter). It will be saved, but the guided pick will never recommend it.'] }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    expect(await screen.findByText(/Contains peanuts/)).toBeInTheDocument()
  })

  it('resolves a line needing a decision by tapping a suggestion', async () => {
    const unmatched = line({
      raw: '1 cup stock',
      descriptor: 'stock',
      ingredientId: null,
      ingredientName: null,
      confidence: 'ambiguous',
      suggestions: [{ id: 20, name: 'Chicken Stock', aliases: [] }],
    })
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(preview({ lines: [unmatched] }))
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Chicken Stock' }))
    expect(screen.getByText('Chicken Stock')).toBeInTheDocument()
  })
})

describe('AddRecipe — saving', () => {
  /**
   * The server rejects an ingredient line carrying none of ingredientId /
   * ingredientName / displayText, and a rejection rolls back the entire
   * recipe (recipe_ingredients' CHECK plus a transactional batch). Sending
   * displayText unconditionally is what makes that unreachable.
   */
  it('gives every line at least a displayText, even an unresolved one', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({ lines: [line(), line({ raw: '1 tbsp gochujang', descriptor: 'gochujang', ingredientId: null, ingredientName: null, confidence: 'none' })] }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    const [type, payload] = submitOp.mock.calls[0]
    expect(type).toBe('recipe.create')
    const ingredients = payload.ingredients as Array<Record<string, unknown>>
    for (const ing of ingredients) {
      expect(ing.ingredientId ?? ing.ingredientName ?? ing.displayText).toBeTruthy()
    }
  })

  /**
   * Live finding: Budget Bytes embeds costs and footnote markers in its
   * ingredient text ("8 oz angel hair pasta*** ($0.54)"). Storing the raw
   * line would put a price in the recipe forever and duplicate the amount,
   * which already has its own column.
   */
  it('stores a clean ingredient name, not the raw source line', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        lines: [line({ raw: '8 oz angel hair pasta*** ($0.54)', descriptor: 'angel hair pasta***', ingredientId: null, ingredientName: null, confidence: 'none' })],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    const ingredients = submitOp.mock.calls[0][1].ingredients as Array<Record<string, unknown>>
    expect(ingredients[0].displayText).toBe('Angel Hair Pasta')
  })

  it('warns inline when a proposed new ingredient matches an existing master canonical key and lets the user 1-tap link it', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([
      {
        id: 369,
        name: 'Bell Pepper',
        aliases: [],
        defaultStore: 'Food Lion',
        groceryLocation: ['Produce'],
        substitutes: [],
        neverPurchase: false,
      },
    ])
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        lines: [line({ raw: '2 bell peppers', descriptor: 'bell peppers', ingredientId: null, ingredientName: null, confidence: 'none' })],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    expect(await screen.findByText(/Already in your pantry as “Bell Pepper”/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add “Bell Peppers”' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Use Bell Pepper' }))
    expect(screen.queryByText(/Already in your pantry as/)).not.toBeInTheDocument()
  })

  it('surfaces non-blocking inline suggestions for culinary synonyms and typos in AddRecipe', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([
      {
        id: 343,
        name: 'Green Onion',
        aliases: [],
        defaultStore: 'Food Lion',
        groceryLocation: ['Produce'],
        substitutes: [],
        neverPurchase: false,
      },
      {
        id: 108,
        name: 'Greek Yogurt',
        aliases: [],
        defaultStore: 'Food Lion',
        groceryLocation: ['Dairy'],
        substitutes: [],
        neverPurchase: false,
      },
    ])
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        lines: [
          line({ raw: '2 scallions', descriptor: 'scallions', ingredientId: null, ingredientName: null, confidence: 'none' }),
          line({ raw: '1 cup greek yoghurt', descriptor: 'greek yoghurt', ingredientId: null, ingredientName: null, confidence: 'none' }),
        ],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    expect(await screen.findByText(/Similar to existing “Green Onion” — use that instead\?/)).toBeInTheDocument()
    expect(screen.getByText(/Similar to existing “Greek Yogurt” — use that instead\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add “Scallions”' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Use Green Onion' }))
    expect(screen.queryByText(/Similar to existing “Green Onion”/)).not.toBeInTheDocument()
  })

  it('sends every step with all four timeline fields (§6.12b / D-21)', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        steps: [{ stepNumber: 1, text: 'Simmer for 20 minutes.', durationMinutes: 20, isPassive: true, dependsOnSteps: [], station: 'stove', durationInferred: true }],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    const steps = submitOp.mock.calls[0][1].steps as Array<Record<string, unknown>> as Array<Record<string, unknown>>
    expect(steps[0]).toMatchObject({ durationMinutes: 20, isPassive: true, dependsOnSteps: [], station: 'stove' })
  })

  it('marks an imported cook time as imported, never as a bucket midpoint', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(preview())
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))
    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    expect(submitOp.mock.calls[0][1].cookTimeSource).toBe('imported')
  })

  it('reports a rejected save instead of pretending it worked', async () => {
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(preview())
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()
    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))
    expect(await screen.findByText(/Couldn't save that recipe/)).toBeInTheDocument()
  })
})


describe('AddRecipe — scanning cookbook photo', () => {
  it('triggers camera OCR and shows confirmation screen', async () => {
    vi.spyOn(photo, 'prepareOcrImage').mockResolvedValue('data:image/jpeg;base64,mock')
    const importSpy = vi.spyOn(api, 'importFromOcr').mockResolvedValue(
      preview({
        draft: { title: 'Cookbook Carbonara', sourceUrl: null, servings: 2, cookTimeMinutes: 20, prepTimeMinutes: 10, imageUrl: null, notes: null },
        lines: [line({ raw: '200g guanciale', descriptor: 'guanciale' })],
        steps: [step({ stepNumber: 1, text: 'Crisp the guanciale in a dry pan.', durationMinutes: 10, isPassive: false, dependsOnSteps: [], station: 'stove' })],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Scan Cookbook' }))
    const input = screen.getByTestId('camera-input')
    const file = new File(['mock content'], 'page.jpg', { type: 'image/jpeg' })
    fireEvent.change(input, { target: { files: [file] } })

    expect(await screen.findByDisplayValue('Cookbook Carbonara')).toBeInTheDocument()
    expect(importSpy).toHaveBeenCalledWith('data:image/jpeg;base64,mock')
  })

  it('displays error if OCR processing fails', async () => {
    vi.spyOn(photo, 'prepareOcrImage').mockRejectedValue(new Error('Failed to compress image'))
    render(<AddRecipe onUnauthorized={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Scan Cookbook' }))
    const input = screen.getByTestId('camera-input')
    const file = new File(['mock content'], 'page.jpg', { type: 'image/jpeg' })
    fireEvent.change(input, { target: { files: [file] } })

    expect(await screen.findByText('Failed to compress image')).toBeInTheDocument()
  })
})

describe('AddRecipe — social video and caption extraction', () => {
  it('extracts recipe fields from pasted social caption', async () => {
    const socialSpy = vi.spyOn(api, 'importFromSocialText').mockResolvedValue(
      preview({
        draft: { title: 'Viral Tomato Feta Pasta', sourceUrl: 'https://tiktok.com/@chef/video/1', servings: 4, cookTimeMinutes: 35, prepTimeMinutes: 5, imageUrl: null, notes: null },
        lines: [line({ raw: '1 block feta cheese', descriptor: 'feta cheese' })],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Social / Caption' }))

    const textarea = screen.getByPlaceholderText(/Paste caption or transcript/i)
    fireEvent.change(textarea, { target: { value: 'Bake 1 block feta cheese and cherry tomatoes at 400F for 35 mins.' } })
    const urlInput = screen.getByPlaceholderText('https://tiktok.com/@chef/video/…')
    fireEvent.change(urlInput, { target: { value: 'https://tiktok.com/@chef/video/1' } })

    fireEvent.click(screen.getByRole('button', { name: 'Extract recipe' }))

    expect(await screen.findByDisplayValue('Viral Tomato Feta Pasta')).toBeInTheDocument()
    expect(socialSpy).toHaveBeenCalledWith(
      'Bake 1 block feta cheese and cherry tomatoes at 400F for 35 mins.',
      'https://tiktok.com/@chef/video/1',
    )
  })
})

describe('AddRecipe — multi-part steps and editing', () => {
  it('renders section badges and part labels for multi-part steps', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        steps: [
          step({ stepNumber: 1, text: 'Boil salted water and cook pasta.', partLabel: 'Pasta', durationMinutes: 10, isPassive: true, dependsOnSteps: [], station: 'stove' }),
          step({ stepNumber: 2, text: 'Whisk eggs with pecorino.', partLabel: 'Sauce', durationMinutes: 3, isPassive: false, dependsOnSteps: [], station: 'prep' }),
        ],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    expect((await screen.findAllByText('Pasta')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Sauce').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/Whisk eggs with pecorino/)).toBeInTheDocument()
  })

  it('allows editing step section label inline', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        steps: [
          step({ stepNumber: 1, text: 'Boil pasta.', partLabel: null, durationMinutes: 10, isPassive: true, dependsOnSteps: [], station: 'stove' }),
        ],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    await screen.findByDisplayValue('Garlic Noodles')
    fireEvent.click(screen.getByRole('button', { name: 'Edit section for step 1' }))

    const input = screen.getByRole('textbox', { name: 'Section label for step 1' })
    fireEvent.change(input, { target: { value: 'Pasta Base' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    expect((await screen.findAllByText('Pasta Base')).length).toBeGreaterThanOrEqual(1)
  })

  it('splits a multi-sentence step into two distinct steps', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        steps: [
          step({ stepNumber: 1, text: 'Heat oil in a skillet. Add garlic and cook until fragrant.', partLabel: 'Sauce', durationMinutes: 5, isPassive: false, dependsOnSteps: [], station: 'stove' }),
        ],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    await screen.findByDisplayValue('Garlic Noodles')
    expect(screen.getByText(/Heat oil in a skillet/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Split step 1' }))

    expect(await screen.findByText('Heat oil in a skillet.')).toBeInTheDocument()
    expect(screen.getByText('Add garlic and cook until fragrant.')).toBeInTheDocument()
  })

  it('saves steps with correct partLabels and dependsOnSteps reset at part boundaries', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        steps: [
          step({ stepNumber: 1, text: 'Cook pasta.', partLabel: 'Pasta', durationMinutes: 10, isPassive: false, dependsOnSteps: [], station: 'stove' }),
          step({ stepNumber: 2, text: 'Drain pasta.', partLabel: 'Pasta', durationMinutes: 1, isPassive: false, dependsOnSteps: [1], station: 'sink' }),
          step({ stepNumber: 3, text: 'Mix sauce.', partLabel: 'Sauce', durationMinutes: 5, isPassive: false, dependsOnSteps: [], station: 'prep' }),
        ],
      }),
    )
    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    fireEvent.click(await screen.findByRole('button', { name: 'Save recipe' }))
    await waitFor(() => expect(submitOp).toHaveBeenCalled())

    const steps = submitOp.mock.calls[0][1].steps as Array<Record<string, unknown>>
    expect(steps).toHaveLength(3)
    expect(steps[0].partLabel).toBe('Pasta')
    expect(steps[0].dependsOnSteps).toEqual([])
    expect(steps[1].partLabel).toBe('Pasta')
    expect(steps[1].dependsOnSteps).toEqual([1])
    expect(steps[2].partLabel).toBe('Sauce')
    expect(steps[2].dependsOnSteps).toEqual([])
  })
})

describe('AddRecipe — cover photo preview and upload', () => {
  it('renders thumbnail preview and uploads cover photo when enabled', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        draft: {
          title: 'Creamy Mushroom Pasta',
          sourceUrl: 'https://example.com/pasta',
          servings: 4,
          cookTimeMinutes: 30,
          prepTimeMinutes: null,
          imageUrl: 'https://example.com/pasta.jpg',
          notes: null,
        },
      }),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const uploadPhoto = vi.spyOn(api, 'uploadRecipePhoto').mockResolvedValue({
      id: 1,
      r2Key: 'recipes/user-123',
      isHero: true,
      source: 'user_photo',
      capturedAt: null,
    })

    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    const img = await screen.findByRole('img', { name: 'Scraped cover photo' })
    expect(img).toHaveAttribute('src', 'https://example.com/pasta.jpg')

    const checkbox = screen.getByRole('checkbox', { name: /Include cover photo/i })
    expect(checkbox).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    await waitFor(() =>
      expect(uploadPhoto).toHaveBeenCalledWith(expect.any(String), {
        imageUrl: 'https://example.com/pasta.jpg',
        isHero: true,
      }),
    )
  })

  it('skips photo upload when "Include cover photo" is unchecked', async () => {
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        draft: {
          title: 'Creamy Mushroom Pasta',
          sourceUrl: 'https://example.com/pasta',
          servings: 4,
          cookTimeMinutes: 30,
          prepTimeMinutes: null,
          imageUrl: 'https://example.com/pasta.jpg',
          notes: null,
        },
      }),
    )
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const uploadPhoto = vi.spyOn(api, 'uploadRecipePhoto').mockResolvedValue({
      id: 1,
      r2Key: 'recipes/user-123',
      isHero: true,
      source: 'user_photo',
      capturedAt: null,
    })

    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    const checkbox = await screen.findByRole('checkbox', { name: /Include cover photo/i })
    fireEvent.click(checkbox)
    expect(checkbox).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }))

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(uploadPhoto).not.toHaveBeenCalled()
  })
})

describe('AddRecipe — searchable ingredient combobox', () => {
  it('allows searching and linking an existing master ingredient', async () => {
    const searchSpy = vi.spyOn(api, 'searchIngredients').mockResolvedValue([
      { id: 42, name: 'Coarse Kosher Salt', defaultStore: null, groceryLocation: [], neverPurchase: false },
    ])
    vi.spyOn(api, 'importFromUrl').mockResolvedValue(
      preview({
        lines: [
          line({
            raw: '1 tsp salt',
            descriptor: 'salt',
            ingredientId: null,
            ingredientName: null,
            confidence: 'none',
            suggestions: [],
          }),
        ],
      }),
    )

    render(<AddRecipe onUnauthorized={noop} />)
    await importUrl()

    const linkBtn = await screen.findByRole('button', { name: /Link existing ingredient/i })
    fireEvent.click(linkBtn)

    const searchInput = screen.getByPlaceholderText('Search existing ingredient…')
    fireEvent.change(searchInput, { target: { value: 'kosher' } })

    await waitFor(() => expect(searchSpy).toHaveBeenCalledWith('kosher'))
    const option = await screen.findByRole('option', { name: 'Coarse Kosher Salt' })
    fireEvent.click(option)

    expect(await screen.findByText('Coarse Kosher Salt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Unlink' }))
    expect(await screen.findByRole('button', { name: /Link existing ingredient/i })).toBeInTheDocument()
  })
})

describe('AddRecipe — copy hygiene and scanning text', () => {
  it('does not mention Workers AI and shows clean scanning busy state', async () => {
    let resolveOcr: (val: api.ImportPreview) => void
    const ocrPromise = new Promise<api.ImportPreview>((resolve) => {
      resolveOcr = resolve
    })
    vi.spyOn(photo, 'prepareOcrImage').mockResolvedValue('data:image/jpeg;base64,mock')
    vi.spyOn(api, 'importFromOcr').mockImplementation(() => ocrPromise)

    render(<AddRecipe onUnauthorized={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Scan Cookbook' }))

    expect(screen.queryByText(/Workers AI/i)).not.toBeInTheDocument()

    const input = screen.getByTestId('camera-input')
    const file = new File(['mock content'], 'page.jpg', { type: 'image/jpeg' })
    fireEvent.change(input, { target: { files: [file] } })

    expect(await screen.findByText('Scanning cookbook page…')).toBeInTheDocument()
    expect(screen.queryByText(/Workers AI/i)).not.toBeInTheDocument()

    resolveOcr!(preview())
  })
})
