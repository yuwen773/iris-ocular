/** 服务端业务码与小程序本地传输错误码。负数只用于本地。 */
export const ERROR_CODE = {
  NOT_LOGIN: 40100,
  FORBIDDEN: 40300,
  CANCELLED: 40013,
  SYSTEM: 50000,
  NETWORK: -1,
  HTTP: -2,
  MALFORMED: -3,
} as const
