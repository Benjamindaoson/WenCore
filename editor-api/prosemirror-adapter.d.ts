// editor-api/prosemirror-adapter.mjs 类型声明（参考适配器；仅契约面，
// 不向外暴露 prosemirror 类型——schema 参数以 unknown 表达）。
import type {EditorAPI,Capabilities,WenDoc} from './contract'

export declare const API_VERSION:string
export declare const CAPABILITIES:Capabilities
/** 构建参考 schema（返回内核对象，前端不得直接使用；仅测试/内核侧）。 */
export declare function createWenSchema():unknown
export interface ProseMirrorAdapterOptions{mount:HTMLElement|string;schema?:unknown;initial?:WenDoc}
export declare function createProseMirrorAdapter(options?:ProseMirrorAdapterOptions):EditorAPI