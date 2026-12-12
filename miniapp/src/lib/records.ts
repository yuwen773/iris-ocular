import type { DiagnosisSummary } from './api'

/**
 * 记录列表跨页保留。
 *
 * <p>判读成功后由判读页置位：记录页下次显示时据此只刷新第一页并与已加载的
 * 后续页合并，而不是每次显示都回到第 1 页重拉（那样已翻到的页全丢了）。
 * 纯存储键，不带平台依赖，页面侧用 Taro 存储读写。
 */
export const RECORDS_DIRTY_KEY = 'iris.miniapp.recordsDirty'

function recordKey(item: DiagnosisSummary): string {
  return item.id ?? `${item.createTime ?? ''}-${item.result ?? ''}`
}

/**
 * 把刷新回来的第一页与已加载的页合并：第一页的顺序为准，后面页里重复的记录
 * 只留一份，其余原样保留在后面。纯函数，改动必须补 `tests/records.test.ts`。
 */
export function mergeRecordPages(
  loaded: DiagnosisSummary[],
  firstPage: DiagnosisSummary[],
): DiagnosisSummary[] {
  const seen = new Set(firstPage.map(recordKey))
  return [...firstPage, ...loaded.filter((item) => !seen.has(recordKey(item)))]
}
