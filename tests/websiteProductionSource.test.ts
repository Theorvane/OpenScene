import { describe, expect, it } from 'vitest';
import { readWebsiteForVideo, readWebsiteMetadata } from '../src/main/websiteProductionSource';

describe('website scene sources', () => {
  it('extracts metadata and decodes text entities without running the page', () => {
    const url = new URL('https://example.com/product');
    expect(readWebsiteMetadata(`
      <head><title>Fallback</title>
      <script>const fake = '<meta property="og:title" content="Not the title">';</script>
      <meta content="Tool &amp; Studio" property="og:title">
      <meta name="description" content="Build &#x2013; then share.">
      <meta property="og:image" content="/cover.png?x=1&amp;y=2"></head>`, url))
      .toEqual({ title: 'Tool & Studio', description: 'Build – then share.', hostname: 'example.com', image: '/cover.png?x=1&y=2' });
  });

  it.each(['file:///index.html', 'https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'https://example.com:8443/'])(
    'rejects unsupported addresses (%s)', async url => {
      await expect(readWebsiteForVideo(url, new AbortController().signal)).rejects.toThrow('publicly accessible HTTPS page');
    }
  );
});
