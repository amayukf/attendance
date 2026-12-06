window.AppApi = (() => {
  async function request(url, options = {}) {
    const config = {
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      ...options
    };

    const response = await fetch(url, config);
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const err = new Error((data && data.error) || `Request failed (${response.status})`);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  }

  return {
    get: (url) => request(url, { method: 'GET' }),
    post: (url, body) => request(url, { method: 'POST', body: JSON.stringify(body || {}) }),
    put: (url, body) => request(url, { method: 'PUT', body: JSON.stringify(body || {}) }),
    patch: (url, body) => request(url, { method: 'PATCH', body: JSON.stringify(body || {}) }),
    del: (url) => request(url, { method: 'DELETE' })
  };
})();
