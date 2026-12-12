// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Route, Routes } from "react-router-dom"

import { ThemeProvider } from "@/components/theme-provider"
import { AdminNewsEditPage } from "./AdminNewsEditPage"
import { changeNewsStatusBatch, getNews, listNewsRevisions, saveNews, uploadNewsCover } from "@/lib/adminApi"

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>()
  return {
    ...actual,
    changeNewsStatusBatch: vi.fn(),
    getNews: vi.fn(),
    listNewsRevisions: vi.fn(),
    saveNews: vi.fn(),
    uploadNewsCover: vi.fn(),
  }
})

// 编辑器本体与样式表只在浏览器管线里有意义：单元测试用同行为的 textarea
// stub 顶上（onChange 直传），不加载真实组件，避免它自带的 CSS 自导入。
vi.mock("@uiw/react-md-editor", () => ({
  default: ({ value, onChange }: { value: string; onChange?: (v: string) => void }) => (
    <textarea
      data-testid="md-editor"
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.mocked(changeNewsStatusBatch).mockReset()
  vi.mocked(getNews).mockReset()
  vi.mocked(listNewsRevisions).mockReset()
  vi.mocked(saveNews).mockReset()
  vi.mocked(uploadNewsCover).mockReset()
})

/** 跨过 30 字守卫的旧版 HTML 正文（可见字符 ≥ 30）。 */
const LEGACY_HTML =
  "<p>这是一段超过三十个字的旧版富文本正文，用来验证插入封面之后保存依然不会把正文写丢。</p>"

function renderPage(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/admin/news/:id/edit" element={<AdminNewsEditPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

/**
 * 以「已有文章」模式打开编辑页。getNews 用常驻实现：保存后 invalidateQueries
 * 会再次取详情，once 值会被第二次调用消费掉。
 */
async function openEditor(
  content: string,
  coverImage?: string,
  status = 0,
  publishTime?: string,
  summary?: string,
) {
  vi.mocked(getNews).mockResolvedValue({
    id: "9001",
    title: "旧文",
    content,
    coverImage,
    status,
    publishTime,
    summary,
  })
  renderPage("/admin/news/9001/edit")
  return await screen.findByRole("button", { name: "保存" })
}

describe("AdminNewsEditPage 保存守卫", () => {
  it("保存待审核后才开放候选稿的发布选项", async () => {
    const draft = {
      id: "9001",
      title: "候选建稿文",
      content: LEGACY_HTML,
      status: 0,
      curationCandidateId: "7001",
    }
    vi.mocked(getNews).mockResolvedValue(draft)
    vi.mocked(saveNews).mockImplementation(async () => {
      vi.mocked(getNews).mockResolvedValue({ ...draft, status: 3 })
      return draft.id
    })
    renderPage("/admin/news/9001/edit")

    fireEvent.change(await screen.findByLabelText("发布状态"), { target: { value: "3" } })
    expect(screen.queryByRole("option", { name: "已发布" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "保存" }))
    await screen.findByRole("option", { name: "已发布" })
    expect(saveNews).toHaveBeenCalledWith(expect.objectContaining({ status: 3 }))
  })

  it("候选稿重新送审后，必须另写审核意见才能发布已提交版本", async () => {
    const article = {
      id: "9001",
      title: "候选建稿文",
      content: LEGACY_HTML,
      summary: "冻结证据摘要，和正文前 30 个字不同",
      status: 2,
      curationCandidateId: "7001",
      currentRevisionNo: 4,
      offlineReason: "旧的下架原因",
    }
    vi.mocked(getNews).mockResolvedValue(article)
    vi.mocked(saveNews).mockImplementation(async () => {
      vi.mocked(getNews).mockResolvedValue({ ...article, status: 3 })
      return article.id
    })
    vi.mocked(changeNewsStatusBatch)
      .mockResolvedValueOnce({ requested: 1, succeeded: 0, failed: 1, message: "须由另一位审发人发布" })
      .mockImplementation(async () => {
        vi.mocked(getNews).mockResolvedValue({ ...article, status: 1 })
        return { requested: 1, succeeded: 1, failed: 0 }
      })
    renderPage("/admin/news/9001/edit")

    const status = await screen.findByLabelText("发布状态")
    const save = screen.getByRole("button", { name: "保存" })
    fireEvent.change(status, { target: { value: "3" } })
    fireEvent.click(save)
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false))
    expect(saveNews).toHaveBeenCalledTimes(1)

    fireEvent.change(status, { target: { value: "1" } })
    fireEvent.click(save)
    await screen.findByText("请输入本次发布的审核意见。")
    expect(saveNews).toHaveBeenCalledTimes(1)
    expect(changeNewsStatusBatch).not.toHaveBeenCalled()

    const note = screen.getByLabelText<HTMLInputElement>("本次审核意见（必填）")
    expect(note.value).toBe("")
    fireEvent.change(note, { target: { value: "  已重新核对当前版本和冻结证据。  " } })
    fireEvent.click(save)
    await screen.findByText("须由另一位审发人发布")
    expect(changeNewsStatusBatch).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("已保存")).toBeNull()

    fireEvent.click(save)
    await waitFor(() => expect(changeNewsStatusBatch).toHaveBeenCalledTimes(2))
    expect(changeNewsStatusBatch).toHaveBeenLastCalledWith([article.id], 1, "已重新核对当前版本和冻结证据。", { [article.id]: 4 })
    expect(saveNews).toHaveBeenCalledTimes(1)
    await screen.findByLabelText("审核意见或下架原因")
  })

  it("候选稿发布保留在途编辑，未送审的改动不能随发布发送", async () => {
    const article = {
      id: "9001",
      title: "候选建稿文",
      content: LEGACY_HTML,
      status: 3,
      curationCandidateId: "7001",
      currentRevisionNo: 4,
    }
    vi.mocked(getNews).mockResolvedValue(article)
    let finishPublish!: () => void
    vi.mocked(changeNewsStatusBatch).mockImplementation(() => new Promise((resolve) => {
      finishPublish = () => {
        vi.mocked(getNews).mockResolvedValue({ ...article, status: 1 })
        resolve({ requested: 1, succeeded: 1, failed: 0 })
      }
    }))
    renderPage("/admin/news/9001/edit")

    fireEvent.change(await screen.findByLabelText("发布状态"), { target: { value: "1" } })
    fireEvent.change(screen.getByLabelText("本次审核意见（必填）"), { target: { value: "已核对证据" } })
    const title = screen.getByLabelText<HTMLInputElement>("标题")
    const save = screen.getByRole("button", { name: "发布" })
    fireEvent.change(title, { target: { value: "未送审的标题" } })
    fireEvent.click(save)
    await screen.findByText("稿件有未保存的改动，请先保存并重新提交审核。")
    expect(changeNewsStatusBatch).not.toHaveBeenCalled()
    expect(saveNews).not.toHaveBeenCalled()

    fireEvent.change(title, { target: { value: article.title } })
    fireEvent.click(save)
    await waitFor(() => expect(changeNewsStatusBatch).toHaveBeenCalledTimes(1))
    fireEvent.change(title, { target: { value: "发布请求在途时改的标题" } })
    finishPublish()
    await screen.findByText(/保存期间的新修改尚未保存/)
    expect(title.value).toBe("发布请求在途时改的标题")
    expect(saveNews).not.toHaveBeenCalled()
  })

  it("候选稿发布携带重新取回的最新修订号，而不是进入页面时的旧值", async () => {
    const article = {
      id: "9001",
      title: "候选建稿文",
      content: LEGACY_HTML,
      status: 3,
      curationCandidateId: "7001",
      currentRevisionNo: 4,
    }
    vi.mocked(getNews).mockResolvedValue(article)
    // 保存（提审）之后详情会重新取回：修订号从 4 前进到 5。
    vi.mocked(saveNews).mockImplementation(async () => {
      vi.mocked(getNews).mockResolvedValue({ ...article, currentRevisionNo: 5 })
      return article.id
    })
    vi.mocked(changeNewsStatusBatch).mockResolvedValue({
      requested: 1,
      succeeded: 1,
      failed: 0,
      failedIds: [],
    })
    renderPage("/admin/news/9001/edit")

    fireEvent.click(await screen.findByRole("button", { name: "保存" }))
    await screen.findByText(/5 \/ —/)

    fireEvent.change(screen.getByLabelText("发布状态"), { target: { value: "1" } })
    fireEvent.change(screen.getByLabelText("本次审核意见（必填）"), {
      target: { value: "已核对最新版本" },
    })
    fireEvent.click(screen.getByRole("button", { name: "发布" }))

    await waitFor(() =>
      expect(changeNewsStatusBatch).toHaveBeenCalledWith(
        ["9001"],
        1,
        "已核对最新版本",
        { "9001": 5 },
      ),
    )
  })

  it("旧 HTML 文章点「插入正文」后再保存，插入的封面不能被丢（P1-1 回归）", async () => {
    vi.mocked(saveNews).mockResolvedValueOnce("9001")
    await openEditor(LEGACY_HTML, "https://cos.test/cover.png")

    fireEvent.click(screen.getByRole("button", { name: "插入正文" }))
    fireEvent.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() => expect(vi.mocked(saveNews)).toHaveBeenCalledTimes(1))
    const body = vi.mocked(saveNews).mock.calls[0][0].content
    // 走的是 Markdown 渲染管线：插入的封面图在里面，而不是原样回传旧 HTML。
    expect(body).toContain("cos.test/cover.png")
    expect(body).not.toBe(LEGACY_HTML)
    expect((await screen.findAllByText("已保存")).length).toBeGreaterThan(0)
  })

  it("上传封面不得把已存在的未保存编辑抹成干净（P1-2 回归）", async () => {
    vi.mocked(uploadNewsCover).mockResolvedValueOnce("https://cos.test/new.png")
    await openEditor("普通 Markdown 正文，三十个字以上才能通过后端守卫。")

    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "改后的标题" } })
    const file = new File(["a"], "cover.png", { type: "image/png" })
    fireEvent.change(screen.getByLabelText("选择封面图片"), { target: { files: [file] } })

    await waitFor(() => expect(vi.mocked(uploadNewsCover)).toHaveBeenCalledTimes(1))
    // 封面已即时写库，但标题的修改仍未保存：保存状态不能翻成「已保存」。
    await screen.findByText("封面已更新")
    expect(screen.getAllByText("未保存").length).toBeGreaterThan(0)
  })

  it("保存请求在途时继续编辑，成功提示不得宣称已全部保存（P1-2 回归）", async () => {
    let resolveSave!: (id: string) => void
    vi.mocked(saveNews).mockImplementation(
      () => new Promise<string>((resolve) => { resolveSave = resolve }),
    )
    await openEditor("普通 Markdown 正文，三十个字以上才能通过后端守卫。")

    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "第一稿" } })
    fireEvent.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(vi.mocked(saveNews)).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "第一稿再加几个字" } })
    resolveSave("9001")

    await screen.findByText(/保存期间的新修改尚未保存/)
    expect(screen.getAllByText("未保存").length).toBeGreaterThan(0)
  })

  it("正文字符与摘要长度按后端口径：代码块内容计入（P2-3 回归）", async () => {
    const content =
      "<p>导语足够长，用来跨过三十字守卫线，并且</p>" +
      `<pre><code>${"b".repeat(40)}</code></pre>`
    await openEditor(content)

    // 代码块内容后端计入可见文本：摘要长度应显示「30 字符」而非「不足 30 字符」。
    await screen.findByText("30 字符")
    expect(screen.queryByText("不足 30 字符")).toBeNull()
  })

  it("Markdown 记号本身不计入正文字符", async () => {
    const markup = "# 标题\n\n> 引用一行\n\n- 条目一\n- 条目二"
    await openEditor(markup)

    await screen.findByText("不足 30 字符")
  })
})

describe("AdminNewsEditPage 完整文章预览", () => {
  it("预览反映未保存的标题与正文，且不触发保存", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "还没保存的标题" } })
    fireEvent.change(await screen.findByTestId("md-editor"), {
      target: { value: "## 第一节\n\n这是预览里应该出现的正文。" },
    })
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    const article = screen.getByRole("heading", { level: 2, name: "还没保存的标题" })
    expect(article.closest(".news-article")).toBeTruthy()
    expect(screen.getByText("这是预览里应该出现的正文。")).toBeTruthy()
    expect(saveNews).not.toHaveBeenCalled()
    // 未发布信息的预览稿不编造发布时间。
    expect(screen.getByText(/预览稿 · 尚未发布/)).toBeTruthy()
  })

  it("预览里的文章标题是 h2，同一页不出现两个 h1", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    // 编辑页自己的 h1（「编辑资讯」）+ 预览里的文章标题（h2）= 一个 h1。
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThan(0)
  })

  it("发布设置栏在预览里无条件收起，未保存修改另行提示", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    // 收起右栏是「切到预览」的结果，与有没有未保存修改无关——
    // 提示语不能写成「有未保存修改所以收起了右栏」这种不存在的因果。
    expect(screen.getByText(/预览时收起发布设置栏/)).toBeTruthy()
    expect(screen.queryByText(/当前有未保存修改/)).toBeNull()

    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "改了标题" } })
    expect(screen.getByText(/当前有未保存修改/)).toBeTruthy()
  })

  it("预览条报出当前模拟的视口宽度", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    // 宽度读数摆在预览条上：管理员窗口窄一点，预览就换一档版式。
    expect(screen.getByText(/模拟视口/)).toBeTruthy()
  })

  it("模拟视口读数写明纵向按声明高度排版，不让人读成访客所见", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    // 纵向尺寸按模拟视口高度算（vh 在设备框里没有对应量），读数要写明。
    expect(screen.getByText(/（纵向按此高度排版）/)).toBeTruthy()
  })

  it("预览条提示是一整句：分句用「；」连接，不被 JSX 换行折出空格", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    // JSX 里的换行会被折叠成空格，渲染出「； 」这种断句——提示语要连成一句。
    const note = document.querySelector(".admin-newsedit__preview-note")?.textContent ?? ""
    expect(note).toContain("同一组件；不会保存")
    expect(note).not.toMatch(/；\s/)
  })

  it("编辑器把「字符」与眉线「字」两套口径写在界面上", async () => {
    await openEditor(LEGACY_HTML)

    // 编辑区数可见字符、眉线数「字」，两者差在哪要看得见，不只藏在 title 里。
    const hint = document.querySelector(".admin-newsedit__editor-hint")?.textContent ?? ""
    expect(hint).toContain("「字符」= 可见字符数")
    expect(hint).toContain("文章眉线的「字」是另一套口径")
  })

  it("已发布文章不摆「预览稿」眉线，待审核 / 下架 / 草稿才摆", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    // status: 0（草稿）fixture：眉线必须存在。
    expect(screen.getByText(/预览稿 · 尚未发布/)).toBeTruthy()
  })

  it("status=1 已发布才走真实发布时间；待审核 / 下架一律不冒充已上线", async () => {
    // 已发布：摆真实发布时间，不摆「预览稿」眉线。
    await openEditor(LEGACY_HTML, undefined, 1, "2026-11-01 09:30:00")
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    expect(screen.queryByText(/预览稿 · 尚未发布/)).toBeNull()
    expect(screen.getByText(/2026-11-01/)).toBeTruthy()
    cleanup()

    // 待审核（3）：公开页看不到，却带着 publishTime——不能显示成已上线。
    await openEditor(LEGACY_HTML, undefined, 3, "2026-11-01 09:30:00")
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    expect(screen.getByText(/预览稿 · 尚未发布/)).toBeTruthy()
    expect(screen.queryByText(/2026-11-01/)).toBeNull()
    cleanup()

    // 下架（2）：同上。
    await openEditor(LEGACY_HTML, undefined, 2, "2026-11-01 09:30:00")
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    expect(screen.getByText(/预览稿 · 尚未发布/)).toBeTruthy()
    expect(screen.queryByText(/2026-11-01/)).toBeNull()
  })

  it("桌面 / 手机切换只改设备框，文章组件还是同一个", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    expect(document.querySelector(".admin-newsedit__device--desktop")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "手机" }))

    expect(document.querySelector(".admin-newsedit__device--mobile")).toBeTruthy()
    expect(document.querySelectorAll(".news-article")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "手机" }).getAttribute("aria-pressed")).toBe("true")
  })

  it("保存后摘要按后端口径显示正文前 30 字，不足时如实说保存会被拒绝", async () => {
    await openEditor("<p>短正文。</p>")
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    expect(screen.getByText("正文不足 30 个字符，保存会被拒绝")).toBeTruthy()

    fireEvent.click(screen.getByRole("tab", { name: "编辑" }))
    fireEvent.change(await screen.findByTestId("md-editor"), {
      target: { value: "一".repeat(40) },
    })
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    // 后端落库的是刚好 30 个字、不带省略号：预览读数必须同形。
    expect(screen.getByText(/^一{30}$/)).toBeTruthy()
  })

  it("库里旧摘要与保存后摘要不同时，两者并列显示", async () => {
    await openEditor(LEGACY_HTML, undefined, 0, undefined, "旧文章手写的九字摘要")
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    expect(screen.getByText(/库里当前摘要：旧文章手写的九字摘要/)).toBeTruthy()
    expect(screen.getByText(/保存后摘要（前 30 字符）/)).toBeTruthy()
  })
})

describe("AdminNewsEditPage 旧版 HTML 预览", () => {
  it("保存后摘要剥掉标签，不把 <p> 当正文显示", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    expect(screen.queryByText(/<p>/)).toBeNull()
    const summary = screen.getByText("保存后摘要（前 30 字符）").parentElement?.textContent ?? ""
    expect(summary).toContain("这是一段超过三十个字的旧版富文本正文")
    expect(summary).not.toContain("<p>")
  })
})

describe("AdminNewsEditPage 预览设备框几何", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** jsdom 没有布局：把 clientWidth 固定成给定宽度，模拟画布有多宽。 */
  function stubCanvasWidth(width: number) {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(width)
  }

  function deviceElement(): HTMLElement {
    const element = document.querySelector<HTMLElement>(".admin-newsedit__device")
    if (!element) throw new Error("预览设备框没渲染出来")
    return element
  }

  it("逻辑宽度固定：桌面 1240 / 手机 390，与公开页同宽即同版式", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    // 版式按逻辑宽度算，不按画布宽度——画布多宽都不改写这两个数。
    expect(deviceElement().style.getPropertyValue("--news-preview-logical-width")).toBe("1240px")

    fireEvent.click(screen.getByRole("button", { name: "手机" }))
    expect(deviceElement().style.getPropertyValue("--news-preview-logical-width")).toBe("390px")
  })

  it("画布装不下逻辑宽度时整体等比缩放，断点不重算", async () => {
    await openEditor(LEGACY_HTML)
    stubCanvasWidth(600)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    const device = deviceElement()
    // 缩放系数 = 画布 / 逻辑宽度；逻辑宽度本身不变（版式没被重排）。
    expect(Number(device.style.getPropertyValue("--news-preview-scale"))).toBeCloseTo(600 / 1240, 6)
    expect(device.style.getPropertyValue("--news-preview-logical-width")).toBe("1240px")
    // 缩放比例写在预览条上：管理员知道自己看的是缩小版，不是另一套版式。
    expect(screen.getByText(/按 48% 等比呈现/)).toBeTruthy()
  })

  it("手机档在更窄的画布里同样按 390 逻辑宽度缩放", async () => {
    await openEditor(LEGACY_HTML)
    stubCanvasWidth(250)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))
    fireEvent.click(screen.getByRole("button", { name: "手机" }))

    const device = deviceElement()
    expect(Number(device.style.getPropertyValue("--news-preview-scale"))).toBeCloseTo(250 / 390, 6)
    expect(device.style.getPropertyValue("--news-preview-logical-width")).toBe("390px")
  })

  it("画布够宽时按 1:1 呈现，不缩不放", async () => {
    await openEditor(LEGACY_HTML)
    stubCanvasWidth(1600)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    expect(deviceElement().style.getPropertyValue("--news-preview-scale")).toBe("1")
    expect(screen.queryByText(/等比呈现/)).toBeNull()
  })

  it("预览画布包着设备框：画布是可用宽度，设备框在里面等比缩放", async () => {
    await openEditor(LEGACY_HTML)
    fireEvent.click(screen.getByRole("tab", { name: "预览" }))

    const stage = document.querySelector(".admin-newsedit__preview-stage")
    expect(stage).toBeTruthy()
    expect(stage?.contains(deviceElement())).toBe(true)
  })
})

describe("AdminNewsEditPage WP-05 溯源与修订历史", () => {
  it("展示候选证据溯源并在点击查看修订历史时懒加载修订抽屉", async () => {
    vi.mocked(getNews).mockResolvedValue({
      id: "9002",
      title: "候选建稿文",
      content: LEGACY_HTML,
      status: 3,
      curationCandidateId: "7001",
      materialRevisionId: "201",
      evidenceSnapshotSha256: "abcdef1234567890".repeat(4),
      currentRevisionNo: 2,
      publishedRevisionNo: null,
    })
    vi.mocked(listNewsRevisions).mockResolvedValue([
      {
        id: "501",
        newsId: "9002",
        revisionNo: 2,
        action: "CREATE_FROM_CANDIDATE",
        status: 3,
        title: "候选建稿文",
        contentSha256: "123456abcdef7890".repeat(4),
        actorRole: "admin",
        reviewNote: "提交复核",
        evidenceSnapshotJson: '{"title":"Myopia Trial"}',
        createdAt: "2026-10-22T10:00:00Z",
      },
    ])

    renderPage("/admin/news/9002/edit")
    await screen.findByText("#7001")
    expect(screen.getByText("#201")).toBeTruthy()
    expect(screen.getByText("abcdef123456…")).toBeTruthy()
    expect(vi.mocked(listNewsRevisions)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "查看修订历史" }))
    await waitFor(() => expect(vi.mocked(listNewsRevisions)).toHaveBeenCalledWith("9002"))
    await screen.findByText(/v2 · 自候选建稿/)
    expect(screen.getByText(/变更\/审核说明：提交复核/)).toBeTruthy()
  })
})

describe("AdminNewsEditPage 本机草稿保护", () => {
  const DRAFT_KEY = "iris.admin-news.draft.9001"

  function seedDraft() {
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        title: "本机改过的标题",
        content: "本机保存的正文，和服务器上的版本不同，长度足够通过三十字守卫。",
        savedAt: Date.parse("2026-12-12T09:30:00+08:00"),
      }),
    )
  }

  function serveArticle() {
    vi.mocked(getNews).mockResolvedValue({
      id: "9001",
      title: "旧文",
      content: LEGACY_HTML,
      status: 0,
    })
  }

  it("本机草稿与服务器不同：先问恢复还是丢弃，恢复后进入表单", async () => {
    seedDraft()
    serveArticle()

    renderPage("/admin/news/9001/edit")
    expect(await screen.findByText(/本机存有一份未提交的草稿/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }))
    expect((screen.getByLabelText("标题") as HTMLInputElement).value).toBe("本机改过的标题")
    expect(screen.getAllByText("未保存").length).toBeGreaterThan(0)
    expect(screen.queryByText(/本机存有一份未提交的草稿/)).toBeNull()
  })

  it("丢弃草稿只删本机副本，正文仍是服务器版本", async () => {
    seedDraft()
    serveArticle()

    renderPage("/admin/news/9001/edit")
    fireEvent.click(await screen.findByRole("button", { name: "丢弃草稿" }))

    expect(screen.queryByText(/本机存有一份未提交的草稿/)).toBeNull()
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull()
    expect((screen.getByLabelText("标题") as HTMLInputElement).value).toBe("旧文")
  })

  it("保存成功后清除本机草稿", async () => {
    vi.mocked(saveNews).mockResolvedValueOnce("9001")
    await openEditor("普通 Markdown 正文，三十个字以上才能通过后端守卫。")

    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "改过的标题" } })
    await waitFor(
      () => expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull(),
      { timeout: 3000 },
    )

    // 保存后重新取回的是新标题：本机草稿与服务器版本一致，没理由再留一份。
    vi.mocked(getNews).mockResolvedValue({
      id: "9001",
      title: "改过的标题",
      content: "普通 Markdown 正文，三十个字以上才能通过后端守卫。",
      status: 0,
    })
    fireEvent.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull())
  })
})
