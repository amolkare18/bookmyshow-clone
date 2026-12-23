// Keep API error messages, including a 429 response's suggested wait time.
export async function apiJson(response, fallback = 'Could not complete the request.') {
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error || fallback)
  return data
}
