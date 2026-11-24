/**
 * 公开品牌配置客户端（WP-02A）。
 *
 * <p>端点：`GET /system/brand`（匿名可读）。三条约定决定了这里的形状：
 * <ul>
 *   <li><b>不阻断首屏</b>：调用方先用 {@link BUILTIN_BRAND} 渲染，配置到达后替换；</li>
 *   <li><b>字段只增不减</b>：未知字段忽略，缺失字段回落到内置值；</li>
 *   <li><b>失败不是异常路径</b>：接口不可用时前端保留内置品牌，页面照常可用。</li>
 * </ul>
 *
 * <p>不走 CSRF 通道：这是只读公开端点，`request` 足够。
 */

import { request } from "./http"

export type BrandAssetPaths = {
  light: string
  dark: string
}

export type PublicBrandSource = "PUBLISHED" | "BUILTIN"

export type PublicBrand = {
  siteName: string
  shortName: string
  logo: BrandAssetPaths
  favicon: BrandAssetPaths
  /** 当前发布版本号；BUILTIN 时为 null。 */
  releaseVersion: number | null
  source: PublicBrandSource
  updatedAt: string | null
}

/**
 * 内置品牌：与 `ConfigKey` 的默认值、`web/public/brand` 的静态资源一一对应。
 * 接口未返回或未加载完成时，页面显示的就是这一份。
 */
export const BUILTIN_BRAND: PublicBrand = {
  siteName: "Iris",
  shortName: "Iris",
  logo: { light: "/brand/iris-optical-light-96.png", dark: "/brand/iris-optical-dark-96.png" },
  favicon: { light: "/brand/iris-favicon.ico", dark: "/brand/iris-favicon.ico" },
  releaseVersion: null,
  source: "BUILTIN",
  updatedAt: null,
}

type RawPublicBrand = {
  siteName?: unknown
  shortName?: unknown
  logo?: { light?: unknown; dark?: unknown } | null
  favicon?: { light?: unknown; dark?: unknown } | null
  releaseVersion?: number | string | null
  source?: unknown
  updatedAt?: string | null
}

const text = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value.trim() : fallback

const assetPaths = (value: RawPublicBrand["logo"], fallback: BrandAssetPaths): BrandAssetPaths => ({
  light: text(value?.light, fallback.light),
  dark: text(value?.dark, fallback.dark),
})

const version = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 把线上响应收敛成前端可安全渲染的形状；任何缺失都用内置值补齐。 */
export function normalizePublicBrand(raw: RawPublicBrand | null | undefined): PublicBrand {
  if (!raw) return BUILTIN_BRAND
  const source = raw.source === "PUBLISHED" ? "PUBLISHED" : "BUILTIN"
  return {
    siteName: text(raw.siteName, BUILTIN_BRAND.siteName),
    shortName: text(raw.shortName, BUILTIN_BRAND.shortName),
    logo: assetPaths(raw.logo, BUILTIN_BRAND.logo),
    favicon: assetPaths(raw.favicon, BUILTIN_BRAND.favicon),
    releaseVersion: source === "PUBLISHED" ? version(raw.releaseVersion) : null,
    source,
    updatedAt: source === "PUBLISHED" ? (raw.updatedAt ?? null) : null,
  }
}

/**
 * 读取公开品牌。
 *
 * <p>**调用方必须容忍它失败**：这是首页的非阻断依赖，失败时保留内置品牌即可。
 * `silentAuth` 保证即使代理把响应错误地变成 401，也不会把匿名访客送去登录页。
 *
 * <p>`cache: "no-store"`：服务端对 BUILTIN 回退响应给的是 `max-age=30`，
 * 那是给 CDN / 代理的；浏览器若照此缓存，发布人在批准发布后的 30 秒内
 * 仍会看到旧的「内置品牌」——发布即生效就变成了「最多延迟 30 秒生效」。
 * 这个请求每个页面加载只发一次，代价可以忽略。
 */
export async function fetchPublicBrand(): Promise<PublicBrand> {
  const raw = await request<RawPublicBrand>(
    "/system/brand",
    { cache: "no-store" },
    { silentAuth: true },
  )
  return normalizePublicBrand(raw)
}
