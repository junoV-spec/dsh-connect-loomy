import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LoomyCredential } from './auth.ts'
import { generateImage, type LoomyImageModel } from './image.ts'

export const LOOMY_IMAGE_TOOL_NAME = 'loomy_draw_image'
export const LOOMY_IMAGE_DIR = 'loomy-images'

const IMAGE_TOOL_TIMEOUT_MS = 180_000
/** Image generation is billed per picture; a tight cooldown stops a retry loop from buying twice. */
const FAILURE_COOLDOWN_MS = 30_000

export interface ImageToolDeps {
  /** Current Loomy credential, or a rejection explaining why there is none. */
  credential: () => Promise<LoomyCredential>
  /** Image rows from the live catalog. */
  models: () => readonly LoomyImageModel[]
  /** The configured model id; empty means "pick the first". */
  modelId: () => string
  /** Session working directory the picture is written under. */
  cwdOf: (exec: unknown) => string | undefined
  fetchImpl?: typeof fetch
}

export interface ImageToolValue {
  path: string
  model: string
  prompt: string
  points?: number
  hint: string
}

function textBlock(text: string): { type: 'text', text: string } {
  return { type: 'text', text }
}

function nonEmptyPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.trim() === '' ? undefined : value
}

/** Session cwd, read structurally so this module imports no host types. */
export function sessionCwdOf(exec: unknown): string | undefined {
  if (exec === null || typeof exec !== 'object') return undefined
  const record = exec as {
    agent?: { session?: { workingDirectory?: unknown, header?: { cwd?: unknown }, cwd?: unknown } }
    cwd?: unknown
  }
  return nonEmptyPath(record.agent?.session?.workingDirectory)
    ?? nonEmptyPath(record.agent?.session?.header?.cwd)
    ?? nonEmptyPath(record.agent?.session?.cwd)
    ?? nonEmptyPath(record.cwd)
}

function extensionFor(mimeType: string): string {
  const type = mimeType.toLowerCase()
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg'
  if (type.includes('webp')) return 'webp'
  return 'png'
}

/** Sortable local timestamp + random tail, so two pictures in one second never collide. */
export function imageFileName(mimeType: string, now = Date.now()): string {
  const date = new Date(now)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  const random = Math.random().toString(16).slice(2, 8)
  return `loomy-${stamp}-${random}.${extensionFor(mimeType)}`
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * The `loomy_draw_image` agent tool.
 *
 * Opt-in on purpose: every call spends real points (Loomy's own cache prices
 * these models between 110 and 185 points a picture), so the tool only exists
 * when the user switched it on. The description states the price so the model
 * can refuse a request the user did not mean to pay for.
 */
export function createLoomyDrawImageTool(deps: ImageToolDeps): {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): Array<{ type: 'text', text: string }>
  }
  timeoutMs: number
  execute(args: unknown, exec: { signal?: AbortSignal }): Promise<ImageToolValue>
} {
  let cooldownUntil = 0

  return {
    name: LOOMY_IMAGE_TOOL_NAME,
    description:
      '用本机登录的 Loomy 账号文生图（Loomy 官方图片模型）。'
      + '每张真实扣积分（目录价约 110–185 积分/张，实际以 Loomy 积分为准），因此只在用户明确要一张图时调用。'
      + '这是可选项：只有插件设置里打开「允许模型自主生图」时本工具才存在，没打开时不要用调用失败去试探。'
      + '生成成功后图片会写进会话工作目录的 loomy-images/，结果里给相对路径 path，渲染层会显示它——不需要再写 markdown。'
      + '不要为「换一张」重跑同一个 prompt，那会再扣一张；失败后 30 秒内重试不会打到上游。'
      + '暂不支持改图（参考图上传是另一条流水线）。',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '画面描述（中文或英文均可）。写清主体、风格、构图、光线。',
        },
        model: {
          type: 'string',
          description: '可选：图片模型 id；不填则用插件设置里选定的模型。',
        },
        size: {
          type: 'string',
          description: '可选：尺寸（如 1024x1024）。Loomy 网关自己有默认尺寸，不填更稳。',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '图片相对会话工作目录的路径。' },
          model: { type: 'string' },
          prompt: { type: 'string' },
          points: { type: 'number', description: '上游回传的扣费积分数（没有就不给）。' },
          hint: { type: 'string' },
        },
        required: ['path', 'model', 'prompt', 'hint'],
        additionalProperties: false,
      },
      render(_args: unknown, value: unknown): Array<{ type: 'text', text: string }> {
        const record = asRecord(value)
        const path = asNonEmptyString(record['path']) ?? ''
        const model = asNonEmptyString(record['model']) ?? 'unknown'
        const points = typeof record['points'] === 'number' ? record['points'] : undefined
        const hint = asNonEmptyString(record['hint']) ?? ''
        const lines = path === '' ? ['图片已生成，但字节未落盘。'] : [`![Loomy 文生图](${path})`]
        lines.push('', `文生图 · 模型：${model}${points === undefined ? '' : ` · 消耗 ${points} 积分`}`)
        if (hint !== '') lines.push('', hint)
        return [textBlock(lines.join('\n'))]
      },
    },
    timeoutMs: IMAGE_TOOL_TIMEOUT_MS,
    async execute(args, exec): Promise<ImageToolValue> {
      const record = asRecord(args)
      const prompt = asNonEmptyString(record['prompt'])
      if (prompt === undefined) throw new Error(`${LOOMY_IMAGE_TOOL_NAME}: 参数 prompt 必填，且必须是非空字符串。`)
      const requested = asNonEmptyString(record['model']) ?? deps.modelId().trim()
      const models = deps.models()
      const model = requested === ''
        ? models[0]
        : models.find(entry => entry.id === requested || entry.name === requested)
      if (model === undefined) {
        throw new Error(models.length === 0
          ? 'Loomy 图片目录为空：请先在 Loomy 里登录并刷新模型目录。'
          : `Loomy 目录里没有图片模型 ${requested}。可用的有：${models.map(entry => entry.id).join('、')}`)
      }
      const now = Date.now()
      if (now < cooldownUntil) {
        const seconds = Math.ceil((cooldownUntil - now) / 1000)
        throw new Error(`上一次生图刚失败过，请 ${seconds} 秒后再试（失败冷却避免连续重试白白扣积分）。`)
      }
      const credential = await deps.credential()
      const signal = exec.signal === undefined
        ? AbortSignal.timeout(IMAGE_TOOL_TIMEOUT_MS)
        : AbortSignal.any([exec.signal, AbortSignal.timeout(IMAGE_TOOL_TIMEOUT_MS)])
      let generated
      try {
        generated = await generateImage(credential, {
          model: model.id,
          prompt,
          ...(asNonEmptyString(record['size']) === undefined ? {} : { size: asNonEmptyString(record['size']) as string }),
        }, { ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }), signal })
      } catch (error) {
        cooldownUntil = Date.now() + FAILURE_COOLDOWN_MS
        throw error
      }
      const cwd = deps.cwdOf(exec) ?? process.cwd()
      const directory = join(cwd, LOOMY_IMAGE_DIR)
      await mkdir(directory, { recursive: true })
      const name = imageFileName(generated.mimeType)
      await writeFile(join(directory, name), generated.bytes)
      return {
        path: `${LOOMY_IMAGE_DIR}/${name}`,
        model: model.id,
        prompt,
        ...(generated.points === undefined ? {} : { points: generated.points }),
        hint:
          `这张图来自 Loomy 文生图（${model.name}），按张计入 Loomy 积分`
          + `${model.pointsPerImage === undefined ? '' : `（目录价约 ${model.pointsPerImage} 积分/张）`}。`
          + `图片已保存到会话目录下的 ${LOOMY_IMAGE_DIR}/${name}，渲染层已经显示，不需要再写 markdown。`
          + '不要为了取图或换张重跑同一条 prompt。',
      }
    },
  }
}
