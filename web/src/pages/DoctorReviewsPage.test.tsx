// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { DoctorReviewsPage } from "./DoctorReviewsPage"
import { reviewApi, type ReviewDetail } from "@/lib/reviewApi"
import { listUsers } from "@/lib/adminApi"
import { diagnosisTaskApi } from "@/lib/diagnosisTaskApi"

const sessionState = vi.hoisted(() => ({
  user: { id: 44, userRole: "doctor" } as { id: number; userRole: string },
}))

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: "authed",
    user: sessionState.user,
  }),
}))
vi.mock("@/components/shell/ProductHeader", () => ({
  ProductHeader: () => null,
}))
vi.mock("@/components/agent/collaboration/DoctorReviewImage", () => ({
  DoctorReviewImage: () => null,
}))
vi.mock("@/lib/reviewApi", () => ({
  reviewApi: {
    list: vi.fn(),
    detail: vi.fn(),
    decide: vi.fn(),
    assign: vi.fn(),
  },
}))
vi.mock("@/lib/adminApi", () => ({
  listUsers: vi.fn(),
}))
vi.mock("@/lib/diagnosisTaskApi", () => ({
  diagnosisTaskApi: { list: vi.fn() },
}))
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
  sessionState.user = { id: 44, userRole: "doctor" }
})

it("shows authorized frozen Vision fields and submits their exact version and digest", async () => {
  vi.stubEnv("VITE_COLLABORATION_ENABLED", "true")
  const frozen: ReviewDetail = {
    reviewId: "review-a",
    taskId: "task-a",
    status: "PENDING",
    assignedAt: "fixture",
    taskVersion: "7",
    draftVersion: 2,
    evidenceVersion: 3,
    materialDigest: "frozen-digest",
    note: null,
    materials: {
      draft: { claims: [] },
      evidence: [],
      agentMessages: [
        {
          role: "VISION",
          sequence: 1,
          state: "COMPLETED",
          output: {
            result: {
              summary: "冻结影像摘要",
              limitations: ["冻结质量限制"],
              reanalysisSuggestion: "REVIEW_QUALITY",
              hiddenReasoning: "隐藏推理不得出现",
            },
          },
        },
        {
          role: "CRITIC",
          sequence: 4,
          state: "COMPLETED",
          output: {
            result: {
              objections: [{ target: "claim:RISK", reason: "冻结具体异议" }],
            },
          },
        },
      ],
    },
  }
  vi.mocked(reviewApi.list).mockResolvedValue([frozen])
  vi.mocked(reviewApi.detail).mockResolvedValue(frozen)
  vi.mocked(reviewApi.decide).mockResolvedValue({
    ...frozen,
    status: "APPROVED",
  })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <DoctorReviewsPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByText("刷新我的复核任务"))
  fireEvent.click(await screen.findByRole("button", { name: /复核任务 1/ }))
  await screen.findByText("冻结结论")
  fireEvent.click(screen.getByText("已冻结的交接与具体异议"))
  expect(screen.getByText("冻结影像摘要")).toBeTruthy()
  expect(screen.getByText("冻结质量限制")).toBeTruthy()
  expect(screen.getByText(/重新核对影像质量/)).toBeTruthy()
  expect(screen.queryByText("隐藏推理不得出现")).toBeNull()
  expect(screen.getByText(/冻结具体异议/)).toBeTruthy()
  fireEvent.click(screen.getByText("冻结材料审核 · 独立路径"))
  fireEvent.change(screen.getByRole("textbox", { name: "复核意见" }), {
    target: { value: "已核对冻结限制" },
  })
  fireEvent.click(screen.getByText("批准当前冻结版本"))

  // 不可逆决定必须先确认：点按钮只打开确认层，不写库。
  expect(reviewApi.decide).not.toHaveBeenCalled()
  expect(screen.getAllByText(/不可覆盖、不可撤回/).length).toBeGreaterThan(0)
  expect(screen.getAllByText(/已核对冻结限制/).length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole("button", { name: "确认批准" }))
  await waitFor(() =>
    expect(reviewApi.decide).toHaveBeenCalledWith(
      frozen,
      "APPROVED",
      "已核对冻结限制",
      expect.any(AbortSignal)
    )
  )
})

it("管理员从接口选项里选任务与医生，提交真实 id 而不是手输", async () => {
  vi.stubEnv("VITE_COLLABORATION_ENABLED", "true")
  sessionState.user = { id: 1, userRole: "admin" }
  vi.mocked(diagnosisTaskApi.list).mockResolvedValue([
    { taskId: "task-abc", status: "WAITING_REVIEW" },
  ])
  vi.mocked(listUsers).mockResolvedValue({
    records: [{ id: "77", userName: "王医生", userAccount: "wang" }],
    total: 1,
    current: 1,
    pages: 1,
  })
  vi.mocked(reviewApi.assign).mockResolvedValue({
    reviewId: "review-new",
    taskId: "task-abc",
    status: "PENDING",
    assignedAt: "now",
  })

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <DoctorReviewsPage />
      </MemoryRouter>
    </QueryClientProvider>
  )

  const taskSelect = (await screen.findByLabelText("待复核任务")) as HTMLSelectElement
  await waitFor(() => expect(taskSelect.querySelectorAll("option")).toHaveLength(2))
  fireEvent.change(taskSelect, { target: { value: "task-abc" } })

  const doctorSelect = screen.getByLabelText("医生账号") as HTMLSelectElement
  await waitFor(() => expect(doctorSelect.querySelectorAll("option")).toHaveLength(2))
  fireEvent.change(doctorSelect, { target: { value: "77" } })

  fireEvent.click(screen.getByRole("button", { name: "明确分配复核" }))
  await waitFor(() =>
    expect(reviewApi.assign).toHaveBeenCalledWith(
      "task-abc",
      "77",
      expect.any(AbortSignal)
    )
  )
})
