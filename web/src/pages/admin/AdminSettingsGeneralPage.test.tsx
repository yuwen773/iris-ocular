// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { ApiError } from "@/lib/api"
import { ThemeProvider } from "@/components/theme-provider"
import { AdminSettingsGeneralPage } from "./AdminSettingsGeneralPage"

vi.mock("@/lib/brand", () => ({
  useBrand: () => ({
    brand: { siteName: "Iris", shortName: "Iris" },
    loaded: true,
    failed: false,
    refresh: vi.fn(),
  }),
}))

vi.mock("@/lib/controlCenterApi", () => ({
  fetchConfigRegistry: vi.fn(),
  fetchActiveConfig: vi.fn(),
  fetchDraft: vi.fn(),
  fetchPublishRequests: vi.fn(),
  fetchReleases: vi.fn(),
  createDraft: vi.fn(),
  updateDraft: vi.fn(),
  validateDraft: vi.fn(),
  requestPublish: vi.fn(),
  approvePublishRequest: vi.fn(),
  rejectPublishRequest: vi.fn(),
  rollbackRelease: vi.fn(),
  newRequestId: () => "req-test",
}))

import {
  approvePublishRequest,
  createDraft,
  fetchActiveConfig,
  fetchConfigRegistry,
  fetchDraft,
  fetchPublishRequests,
  fetchReleases,
  requestPublish,
  rollbackRelease,
  updateDraft,
  validateDraft,
  type ActiveConfig,
  type Draft,
  type Release,
  type Registry,
} from "@/lib/controlCenterApi"

const REGISTRY: Registry = {
  schemaVersion: 1,
  keys: [
    { key: "brand.siteName", type: "STRING", defaultValue: "Iris", minLength: 2, maxLength: 40 },
    { key: "brand.shortName", type: "STRING", defaultValue: "Iris", minLength: 2, maxLength: 40 },
  ],
}

function activeConfig(overrides: Partial<ActiveConfig> = {}): ActiveConfig {
  return {
    releaseId: null,
    releaseVersion: null,
    schemaVersion: 1,
    digest: null,
    source: "DEFAULT",
    values: { "brand.siteName": "Iris", "brand.shortName": "Iris" },
    updatedTime: null,
    ...overrides,
  }
}

function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 1,
    revision: 0,
    status: "NONE",
    values: {},
    validationRevision: null,
    validationResult: null,
    updatedBy: null,
    updateTime: null,
    ...overrides,
  }
}

function release(id: number, version: number, siteName: string): Release {
  return {
    id,
    releaseVersion: version,
    schemaVersion: 1,
    digest: "a".repeat(64),
    rollbackFromReleaseId: null,
    createdBy: 1,
    createdTime: "2026-11-24T10:00:00+08:00",
    values: { "brand.siteName": siteName, "brand.shortName": siteName },
  }
}

function stage(input: {
  active?: ActiveConfig
  current?: Draft
  pending?: Awaited<ReturnType<typeof fetchPublishRequests>>["records"]
  releases?: Release[]
} = {}) {
  vi.mocked(fetchConfigRegistry).mockResolvedValue(REGISTRY)
  vi.mocked(fetchActiveConfig).mockResolvedValue(input.active ?? activeConfig())
  vi.mocked(fetchDraft).mockResolvedValue(input.current ?? draft())
  vi.mocked(fetchPublishRequests).mockResolvedValue({
    records: input.pending ?? [],
    total: input.pending?.length ?? 0,
    page: 1,
    pageSize: 20,
  })
  vi.mocked(fetchReleases).mockResolvedValue({
    records: input.releases ?? [],
    total: input.releases?.length ?? 0,
    page: 1,
    pageSize: 20,
  })
}

function renderPage() {
  return render(
    <ThemeProvider>
      <AdminSettingsGeneralPage />
    </ThemeProvider>,
  )
}

async function siteInput(): Promise<HTMLInputElement> {
  return (await screen.findByLabelText(/站点名称 · SITE NAME/)) as HTMLInputElement
}

afterEach(() => {
  cleanup()
  vi.mocked(fetchConfigRegistry).mockReset()
  vi.mocked(fetchActiveConfig).mockReset()
  vi.mocked(fetchDraft).mockReset()
  vi.mocked(fetchPublishRequests).mockReset()
  vi.mocked(fetchReleases).mockReset()
  vi.mocked(createDraft).mockReset()
  vi.mocked(updateDraft).mockReset()
  vi.mocked(validateDraft).mockReset()
  vi.mocked(requestPublish).mockReset()
  vi.mocked(approvePublishRequest).mockReset()
  vi.mocked(rollbackRelease).mockReset()
})

describe("AdminSettingsGeneralPage · 编辑与预览", () => {
  it("用草稿值填充表单，输入即时反映到预览，并标记未保存", async () => {
    stage({
      current: draft({
        revision: 1,
        status: "DRAFT",
        values: { "brand.siteName": "Acme 眼科", "brand.shortName": "Acme" },
      }),
    })
    renderPage()

    const input = await siteInput()
    expect(input.value).toBe("Acme 眼科")
    expect(screen.getByText("Acme 眼科 · 眼底影像判读")).toBeTruthy()

    fireEvent.change(input, { target: { value: "Beta 眼科" } })

    expect(screen.getByText("Beta 眼科 · 眼底影像判读")).toBeTruthy()
    expect(screen.getByText("有未保存修改")).toBeTruthy()
    expect((screen.getByRole("button", { name: "保存草稿" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("保存草稿时携带当前 revision，并保留草稿里未编辑的键", async () => {
    stage({
      current: draft({
        revision: 3,
        status: "VALIDATED",
        values: {
          "brand.siteName": "Acme",
          "brand.shortName": "Acme",
          "brand.logo.light": "0123456789abcdef0123456789abcdef",
        },
        validationRevision: 3,
      }),
    })
    vi.mocked(updateDraft).mockResolvedValue(
      draft({
        revision: 4,
        status: "DRAFT",
        values: { "brand.siteName": "Beta", "brand.shortName": "Acme" },
      }),
    )
    renderPage()

    const input = await siteInput()
    fireEvent.change(input, { target: { value: "Beta" } })
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }))

    await waitFor(() => expect(vi.mocked(updateDraft)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(updateDraft).mock.calls[0][0]).toBe(1)
    expect(vi.mocked(updateDraft).mock.calls[0][1]).toMatchObject({
      "brand.siteName": "Beta",
      "brand.shortName": "Acme",
      "brand.logo.light": "0123456789abcdef0123456789abcdef",
    })
    expect(vi.mocked(updateDraft).mock.calls[0][2]).toBe(3)
    expect(vi.mocked(createDraft)).not.toHaveBeenCalled()
  })

  it("首次保存使用创建端点，不发 expectedRevision", async () => {
    stage()
    vi.mocked(createDraft).mockResolvedValue(
      draft({ revision: 1, status: "DRAFT", values: {} }),
    )
    renderPage()

    const input = await siteInput()
    fireEvent.change(input, { target: { value: "Beta" } })
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }))

    await waitFor(() => expect(vi.mocked(createDraft)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createDraft).mock.calls[0][0]).toMatchObject({ "brand.siteName": "Beta" })
    expect(vi.mocked(updateDraft)).not.toHaveBeenCalled()
  })
})

describe("AdminSettingsGeneralPage · 校验与发布闸门", () => {
  it("服务端字段错误映射到对应输入，并给出可读长度提示", async () => {
    stage({ current: draft({ revision: 2, status: "DRAFT", values: {} }) })
    vi.mocked(validateDraft).mockResolvedValue({
      id: 1,
      revision: 2,
      valid: false,
      fieldErrors: { "brand.siteName": ["LENGTH_OUT_OF_RANGE"] },
    })
    renderPage()

    await siteInput()
    fireEvent.click(screen.getByRole("button", { name: "校验草稿" }))

    expect((await screen.findAllByText(/长度需为 2–40 个字符/)).length).toBeGreaterThan(0)
    expect((await siteInput()).getAttribute("aria-invalid")).toBe("true")
  })

  it("已校验的草稿才能申请发布；申请携带 revision 与当前线上版本", async () => {
    stage({
      active: activeConfig({ releaseId: 5, releaseVersion: 2, source: "RELEASE" }),
      current: draft({
        revision: 4,
        status: "VALIDATED",
        values: { "brand.siteName": "Acme", "brand.shortName": "Acme" },
        validationRevision: 4,
      }),
    })
    vi.mocked(requestPublish).mockResolvedValue({
      id: 7,
      status: "PENDING",
      draftRevision: 4,
      payloadDigest: "a".repeat(64),
      validationDigest: "b".repeat(64),
      expectedActiveReleaseId: 5,
      note: null,
      requestedBy: 1,
      requestedTime: null,
      decidedBy: null,
      decidedTime: null,
      decisionReason: null,
      releaseId: null,
    })
    renderPage()

    await siteInput()
    const button = screen.getByRole("button", { name: "提交发布申请" })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(button)

    await waitFor(() => expect(vi.mocked(requestPublish)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(requestPublish).mock.calls[0][1]).toMatchObject({
      revision: 4,
      expectedActiveReleaseId: 5,
      requestId: "req-test",
    })
    expect(await screen.findByText(/已提交发布申请 #7/)).toBeTruthy()
  })

  it("有未保存修改时不允许提交发布申请", async () => {
    stage({
      current: draft({
        revision: 4,
        status: "VALIDATED",
        values: { "brand.siteName": "Acme", "brand.shortName": "Acme" },
        validationRevision: 4,
      }),
    })
    renderPage()

    const input = await siteInput()
    fireEvent.change(input, { target: { value: "Beta" } })

    expect((screen.getByRole("button", { name: "提交发布申请" }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText("当前有未保存修改，请先保存再申请。")).toBeTruthy()
  })
})

describe("AdminSettingsGeneralPage · 权限与回滚", () => {
  it("批准被服务端以 40301 拒绝时，界面如实说明发布人名单限制", async () => {
    stage({
      pending: [
        {
          id: 9,
          status: "PENDING",
          draftRevision: 4,
          payloadDigest: "a".repeat(64),
          validationDigest: "b".repeat(64),
          expectedActiveReleaseId: null,
          note: "品牌更名",
          requestedBy: 1,
          requestedTime: "2026-11-24T10:00:00+08:00",
          decidedBy: null,
          decidedTime: null,
          decisionReason: null,
          releaseId: null,
        },
      ],
    })
    vi.mocked(approvePublishRequest).mockRejectedValue(
      new ApiError(40301, "当前账号不在配置发布人名单内"),
    )
    renderPage()

    await siteInput()
    fireEvent.click(screen.getByRole("button", { name: "批准并发布" }))

    expect(await screen.findByText(/被服务端拒绝（40301）/)).toBeTruthy()
    expect(screen.getByText(/仅对配置发布人名单内/)).toBeTruthy()
  })

  it("回滚确认后按当前活跃版本发条件请求，并新建版本而不是覆盖历史", async () => {
    stage({
      active: activeConfig({ releaseId: 2, releaseVersion: 2, source: "RELEASE" }),
      current: draft({ revision: 2, status: "VALIDATED", values: {}, validationRevision: 2 }),
      releases: [release(2, 2, "Version Two"), release(1, 1, "Version One")],
    })
    vi.mocked(rollbackRelease).mockResolvedValue(release(3, 3, "Version One"))
    renderPage()

    await siteInput()
    fireEvent.click(screen.getByRole("button", { name: "回滚到此版本" }))
    fireEvent.click(await screen.findByRole("button", { name: "确认回滚" }))

    await waitFor(() => expect(vi.mocked(rollbackRelease)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(rollbackRelease).mock.calls[0][0]).toBe(1)
    expect(vi.mocked(rollbackRelease).mock.calls[0][1]).toMatchObject({
      expectedActiveReleaseId: 2,
      requestId: "req-test",
    })
    expect(await screen.findByText(/已回滚：生成新版本 v3/)).toBeTruthy()
  })
})
