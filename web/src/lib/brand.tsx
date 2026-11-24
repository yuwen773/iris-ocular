/**
 * 全站品牌 Provider（WP-02A，ADR D8）。
 *
 * <p>规则只有一条：**先用内置品牌渲染，配置到了再替换**。公开品牌接口不是首屏的
 * 阻断依赖——请求失败、超时、后端配置存储故障，页面都照常显示内置品牌。
 *
 * <p>为什么不用 TanStack Query：这份数据在路由之外、只读、每个页面加载取一次，
 * 不需要缓存失效体系；反而要保证「Provider 挂载即渲染」，不能经过 suspense/loader。
 *
 * <p>{@link useBrand} 在 Provider 之外返回内置品牌，而不是抛错：`Wordmark` 这类
 * 视觉原子在认证页、错误页、独立测试里都会单独挂载，没有理由要求它们必须包一层
 * Provider 才能显示「Iris」。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"

import { BUILTIN_BRAND, fetchPublicBrand, type PublicBrand } from "./brandApi"

type BrandState = {
  brand: PublicBrand
  /** 是否已经完成一次读取（无论成功失败）；失败时 brand 仍是内置值。 */
  loaded: boolean
  /** 读取失败（网络 / 5xx）；公开侧不展示这个状态，仅供诊断与测试。 */
  failed: boolean
}

export type BrandValue = BrandState & {
  /** 发布后主动拉一次最新公开配置（管理端发布成功时调用）。 */
  refresh: () => Promise<void>
}

const BrandContext = createContext<BrandValue | null>(null)

/** 并发首屏只发一次请求（StrictMode 双挂载也不会变成两次）。 */
let inflight: Promise<PublicBrand> | null = null

function loadShared(): Promise<PublicBrand> {
  if (!inflight) {
    inflight = fetchPublicBrand().finally(() => {
      inflight = null
    })
  }
  return inflight
}

export function BrandProvider({ children }: { children: ReactNode }): ReactElement {
  const [state, setState] = useState<BrandState>({
    brand: BUILTIN_BRAND,
    loaded: false,
    failed: false,
  })
  /** 多次 refresh 只有最后一次落地：晚归的旧响应不能把新品牌改回去。 */
  const epochRef = useRef(0)

  const refresh = useCallback(async () => {
    const epoch = ++epochRef.current
    try {
      const brand = await loadShared()
      if (epoch === epochRef.current) {
        setState({ brand, loaded: true, failed: false })
      }
    } catch {
      if (epoch === epochRef.current) {
        setState((prev) => ({ brand: prev.brand, loaded: true, failed: true }))
      }
    }
  }, [])

  useEffect(() => {
    // 与 SessionProvider 同一种写法：首个操作 await 外部系统，state 只在其续体里落地。
    void (async () => {
      await refresh()
    })()
  }, [refresh])

  // 浏览器标题属于品牌展示面（PRD FR-05）；内置值来自 index.html，这里只做运行时替换。
  useEffect(() => {
    document.title = `${state.brand.siteName} · 眼底影像判读`
  }, [state.brand.siteName])

  const value = useMemo<BrandValue>(
    () => ({ ...state, refresh }),
    [state, refresh],
  )

  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>
}

const DETACHED: BrandValue = {
  brand: BUILTIN_BRAND,
  loaded: false,
  failed: false,
  refresh: async () => {},
}

export function useBrand(): BrandValue {
  return useContext(BrandContext) ?? DETACHED
}
