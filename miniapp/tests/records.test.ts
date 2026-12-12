import { describe, expect, it } from 'vitest'
import { mergeRecordPages } from '@/lib/records'
import type { DiagnosisSummary } from '@/lib/api'

function rec(id: string): DiagnosisSummary {
  return { id, createTime: '2026-11-24 09:41:52', result: '正常' }
}

describe('记录第一页刷新合并', () => {
  it('新记录在前，已加载的后续页原样保留', () => {
    const loaded = [rec('3'), rec('2'), rec('1')]
    const firstPage = [rec('4'), rec('3'), rec('2')]
    expect(mergeRecordPages(loaded, firstPage).map((item) => item.id)).toEqual(['4', '3', '2', '1'])
  })

  it('没有新记录时合并结果与原列表一致，不重复', () => {
    const loaded = [rec('2'), rec('1')]
    const firstPage = [rec('2'), rec('1')]
    expect(mergeRecordPages(loaded, firstPage).map((item) => item.id)).toEqual(['2', '1'])
  })

  it('已加载为空时就是第一页本身', () => {
    expect(mergeRecordPages([], [rec('1')]).map((item) => item.id)).toEqual(['1'])
  })

  it('没有 id 时用时间与结果去重', () => {
    const noId: DiagnosisSummary = { createTime: '2026-11-24 09:41:52', result: '青光眼' }
    const firstPage: DiagnosisSummary[] = [{ ...noId }, rec('1')]
    const merged = mergeRecordPages([noId], firstPage)
    expect(merged).toHaveLength(2)
    expect(merged[0]).toEqual(noId)
  })
})
