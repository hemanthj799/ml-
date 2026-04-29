const BASE_URL = 'http://localhost:8000';

export async function fetchGraph() {
  const response = await fetch(`${BASE_URL}/graph?t=${Date.now()}`, {
    cache: 'no-store'
  });
  if (!response.ok) throw new Error('Failed to fetch graph');
  return response.json();
}

export async function fetchNode(id: string) {
  const response = await fetch(`${BASE_URL}/node/${id}`);
  if (!response.ok) throw new Error('Failed to fetch node details');
  return response.json();
}

export async function injectChain() {
  const response = await fetch(`${BASE_URL}/inject-chain`, {
    method: 'POST',
  });
  if (!response.ok) throw new Error('Failed to inject mule chain');
  return response.json();
}

export function reportUrl(id: string) {
  return `${BASE_URL}/report/${id}`;
}
