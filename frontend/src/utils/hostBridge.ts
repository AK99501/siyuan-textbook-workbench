export function isEmbeddedInSiyuan(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') === 'embedded' || window.parent !== window;
}

export function getAssociatedDocId(): string | null {
  return new URLSearchParams(window.location.search).get('docId');
}

function resolveTargetParentOrigin(): string {
  const raw = new URLSearchParams(window.location.search).get('parentOrigin');
  if (raw && raw !== 'null') {
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.origin === raw
      ) {
        return parsed.origin;
      }
    } catch {
      // 非法 parentOrigin 参数忽略并走下方安全兜底
    }
  }
  // 兜底原因：当思源宿主运行于 file:// 或自定义 Electron 协议等无标准 HTTP(S) origin 的环境时，
  // postMessage 不支持以 'null' 作为精确 targetOrigin，保留 '*' 确保内嵌跳转指令不失效（消息仅含跳转 URL 或块 ID，不含敏感凭证）。
  return '*';
}

export function openExternalFullscreenUrl(url: string): void {
  if (isEmbeddedInSiyuan() && window.parent !== window) {
    window.parent.postMessage(
      {
        type: 'TB_OPEN_EXTERNAL',
        url,
      },
      resolveTargetParentOrigin()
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
      resolveTargetParentOrigin()
    );
    return;
  }
  window.location.href = `siyuan://blocks/${blockId}`;
}
