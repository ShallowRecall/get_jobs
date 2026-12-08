/**
 * 后端 API 根地址 —— 全站唯一读取入口。
 *
 * 之前这个地址是逐处硬编码的：39 处 http://localhost:8888 散在 11 个文件里，
 * 改一次后端端口就得全项目搜索替换，漏一处就是页面上某个按钮静默失效。
 *
 * 取值优先级：
 *   1. 静态生产页从后端的 6866 端口打开时，使用当前页面同源的 /api —— 避免 localhost 指向错误设备
 *   2. NEXT_PUBLIC_API_BASE —— 临时覆盖用（NEXT_PUBLIC_ 前缀是 Next.js 注入浏览器端的要求）
 *   3. API_BASE_URL         —— next.config.ts 从 front/server.config.js 的 api.baseUrl 注入
 *   4. 兜底字面量           —— 上面都没有时才用，需与 application.yaml 的 server.port 一致
 *
 * 也就是说：平时改端口只改 front/server.config.js 和后端 application.yaml 两处。
 */
const configuredApiBase =
  process.env.NEXT_PUBLIC_API_BASE ||
  process.env.API_BASE_URL ||
  'http://localhost:9527'

// Spring Boot 在生产静态模式下会同时把管理页和 API 暴露在 6866 端口。
// 只对生产构建启用同源请求；Next 开发服务器虽然也常用 6866，但它本身不代理后端，
// 仍应使用 server.config.js 中的 9527 地址。
const servedByBackendStaticPort =
  typeof window !== 'undefined' &&
  process.env.NODE_ENV === 'production' &&
  window.location.port === '6866'

export const API_BASE = servedByBackendStaticPort ? '' : configuredApiBase

/** 拼接后端接口地址，path 以 / 开头，例如 apiUrl('/api/boss/config') */
export function apiUrl(path: string): string {
  return `${API_BASE}${path}`
}
