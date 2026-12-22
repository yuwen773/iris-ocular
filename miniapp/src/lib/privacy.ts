/**
 * 隐私授权。
 *
 * <p>自 2023-10-17 起，小程序在调用相机/相册等接口前必须先完成隐私授权。
 * 未在小程序后台声明对应信息时，平台会直接禁用接口；这里的调用只是把平台的
 * 授权弹窗在「用户第一次要拍照」这个时刻触发，而不是一进小程序就弹。
 *
 * <p>平台弹窗只有「同意/拒绝」，不说明为什么要你的影像——所以页面先用自建弹层
 * （`components/PrivacyDialog`）讲清用途，用户点「同意并继续」后再调
 * {@link requirePrivacyAuthorize} 走平台确认。
 *
 * <p>基础库低于 2.32.3 没有这组接口——此时仍先走自建弹层拿到同意再放行
 * （fail-closed 到本地同意层，而不是直接视为已授权）。
 * 真机上是否合规以公众平台的《用户隐私保护指引》声明为准。
 */
export interface PrivacyStatus {
  /** true 表示还没授权，调用相机/相册前必须先走一次授权。 */
  needAuthorization: boolean
  /** 平台后台配置的隐私指引名称，用于弹层文案。 */
  contractName?: string
}

interface PrivacyApi {
  getPrivacySetting?: (options: {
    success: (res: { needAuthorization: boolean; privacyContractName?: string }) => void
    fail: () => void
  }) => void
  requirePrivacyAuthorize?: (options: { success: () => void; fail: () => void }) => void
  openPrivacyContract?: (options: { fail?: () => void }) => void
}

function privacyApi(): PrivacyApi {
  return wx as unknown as PrivacyApi
}

export function getPrivacyStatus(): Promise<PrivacyStatus> {
  return new Promise((resolve) => {
    const api = privacyApi()
    if (!api.getPrivacySetting) {
      // 查不到平台授权状态按「需要授权」处理：先走自建弹层，不直接放行相机/相册。
      resolve({ needAuthorization: true })
      return
    }
    api.getPrivacySetting({
      success: (res) =>
        resolve({
          needAuthorization: Boolean(res.needAuthorization),
          contractName: res.privacyContractName,
        }),
      // 查询失败 fail-closed：要求先走授权弹层；真机平台拦截只是兜底，不是本地放行的理由。
      fail: () => resolve({ needAuthorization: true }),
    })
  })
}

/** 弹平台的隐私授权框；返回是否已授权。旧基础库视为已授权。 */
export function requirePrivacyAuthorize(): Promise<boolean> {
  return new Promise((resolve) => {
    const api = privacyApi()
    if (!api.requirePrivacyAuthorize) {
      // 旧基础库没有平台接口：自建弹层的同意即为本地授权门的结果。
      resolve(true)
      return
    }
    api.requirePrivacyAuthorize({
      success: () => resolve(true),
      fail: () => resolve(false),
    })
  })
}

/** 打开《小程序用户隐私保护指引》全文。 */
export function openPrivacyContract(): void {
  privacyApi().openPrivacyContract?.({ fail: () => undefined })
}
