export const NUMBER_API_URL = 'https://v0-pcare.vercel.app/api/next-number';

/**
 * Fetches the next participant card number from the backend API.
 *
 * Kept in React Native rather than inside the WebView because a WebView
 * enforces CORS for cross-origin fetches, while the browser extension this
 * project replaces did not. Rules from ANDROID_PORT.md 3.5: `no-store`,
 * 15 second timeout, `{numbers: string}` shape.
 */
export async function fetchNextNumber(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(NUMBER_API_URL, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-store' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Number API error ${response.status}`);
    const data = (await response.json()) as { numbers?: unknown };
    if (typeof data.numbers !== 'string' || !data.numbers.trim()) {
      throw new Error('Number API returned no number');
    }
    return data.numbers;
  } finally {
    clearTimeout(timer);
  }
}
