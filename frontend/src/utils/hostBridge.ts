export function isEmbeddedInSiyuan(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') === 'embedded' || window.parent !== window;
}

export function getAssociatedDocId(): string | null {
  return new URLSearchParams(window.location.search).get('docId');
}

export function openExternalFullscreenUrl(url: string): void {
  if (isEmbeddedInSiyuan() && window.parent !== window) {
    window.parent.postMessage(
      {
        type: 'TB_OPEN_EXTERNAL',
        url,
      },
      '*'
    );
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function navigateToSiyuanBlock(blockId: string): void {
  if (!blockId) return;
  if (isEmbeddedInSiyuan() && window.parent !== window) {
    window.parent.postMessage(
      {
        type: 'TB_OPEN_SIYUAN_BLOCK',
        blockId,
      },
      '*'
    );
    return;
  }
  window.location.href = `siyuan://blocks/${blockId}`;
}
