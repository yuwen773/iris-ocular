import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { RiskTag } from "@/components/RiskTag"
import { describeError } from "@/lib/api"
import { getDailyCuration, setDailyCurationPaused } from "@/lib/newsWorkbenchApi"
import { queryKeys } from "@/lib/queryKeys"

const BATCH_STATUS: Record<string, string> = {
  RUNNING: "精选中",
  COMPLETE: "已完成",
  CAPACITY: "达到供稿或积压上限",
  PAUSED: "已由值班人暂停",
  FAULT: "待值班人处理",
}
const PAUSE_REASON: Record<string, string> = {
  MANUAL: "值班人暂停",
  INTERRUPTED: "批次中断",
  AWAITING_RECONCILIATION: "生产模型结果待对账",
  MODEL_OUTCOME_UNKNOWN: "生产模型结果未知",
  BATCH_FAILED: "批次执行失败",
}

export function AdminNewsDailyCuration() {
  const client = useQueryClient()
  const key = [...queryKeys.admin.newsWorkbench.all, "daily-curation"]
  const query = useQuery({ queryKey: key, queryFn: getDailyCuration, refetchInterval: 60_000 })
  const control = useMutation({
    mutationFn: setDailyCurationPaused,
    onSuccess: status => client.setQueryData(key, status),
  })
  const status = query.data
  const problem = control.error ?? query.error
  return (
    <section className="admin-workbench__sourcecard" aria-label="每日精选供稿">
      <div className="admin-workbench__sourcehead">
        <h2 className="admin-workbench__sourcename">每日精选供稿</h2>
        {status && <RiskTag risk={status.enabled && !status.pauseReason ? "normal" : "attention"}>
          {status.pauseReason ? "暂停" : status.enabled ? "已开启" : "未开启"}
        </RiskTag>}
      </div>
      {query.isPending && <p role="status">正在加载每日精选状态…</p>}
      {problem && <p role="alert">{describeError(problem).text}</p>}
      {status && <>
        <p className="admin-workbench__note">待编辑和待审稿件 {status.pending} / {status.queueLimit} 篇</p>
        {status.latest && <p className="admin-workbench__note">
          最近批次 {status.latest.day} · {BATCH_STATUS[status.latest.status] ?? status.latest.status} · 已供稿 {status.latest.sent} 篇
          {status.latest.reason === "BUDGET_EXHAUSTED" && " · 当日模型预算已用完"}
        </p>}
        {status.pauseReason && <p className="admin-workbench__note">
          {PAUSE_REASON[status.pauseReason] ?? status.pauseReason}。处理后可恢复后续日批。
        </p>}
        {!status.enabled && <p className="admin-workbench__note">
          自动精选当前未开启，这里只显示状态；开启后才会出现暂停按钮。
        </p>}
        {status.enabled && !status.canManage && <p className="admin-workbench__note">
          当前账号只能查看运行状态；暂停或恢复需要值班人或管理员操作。
        </p>}
        {status.enabled && status.canManage && <button
          type="button"
          className="admin-btn admin-btn--ghost"
          disabled={control.isPending}
          aria-busy={control.isPending}
          onClick={() => control.mutate(!status.pauseReason)}
        >
          {control.isPending
            ? status.pauseReason ? "正在恢复…" : "正在暂停…"
            : status.pauseReason ? "恢复自动精选" : "暂停自动精选"}
        </button>}
      </>}
    </section>
  )
}
