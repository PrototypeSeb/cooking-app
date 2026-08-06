/**
 * Generic Notion property readers, shared by every mapping module.
 *
 * Notion's page.properties shape is `{ [name]: { type, [type]: value } }` —
 * these pull the plain value out of that envelope for each property type
 * the four Cooking databases actually use. Kept separate from the mapping
 * logic (taxonomy.ts etc.) so the "how do I read a Notion select" question
 * is answered in exactly one place.
 */

export type NotionPage = {
  id: string
  created_time: string
  properties: Record<string, any>
}

export function titleOf(page: NotionPage, propName = 'Meals'): string {
  const prop = page.properties[propName]
  if (!prop || prop.type !== 'title') return ''
  return prop.title.map((t: any) => t.plain_text).join('').trim()
}

export function selectOf(page: NotionPage, propName: string): string | null {
  const prop = page.properties[propName]
  return prop?.select?.name ?? null
}

export function multiSelectOf(page: NotionPage, propName: string): string[] {
  const prop = page.properties[propName]
  return (prop?.multi_select ?? []).map((o: any) => o.name)
}

export function richTextOf(page: NotionPage, propName: string): string {
  const prop = page.properties[propName]
  if (!prop || prop.type !== 'rich_text') return ''
  return prop.rich_text.map((t: any) => t.plain_text).join('').trim()
}

export function checkboxOf(page: NotionPage, propName: string): boolean {
  return page.properties[propName]?.checkbox === true
}

export function relationIds(page: NotionPage, propName: string): string[] {
  const prop = page.properties[propName]
  return (prop?.relation ?? []).map((r: any) => r.id)
}
