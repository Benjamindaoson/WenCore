// editor-api/registry.mjs 类型声明（Editor API v1.0.0，内核无关）。
import type {EditorAPI,Capabilities} from './contract'

export declare const API_VERSION:string
export interface AdapterMeta{replace?:boolean;[k:string]:unknown}
export interface CreateOptions{
 requireCapabilities?:Partial<Record<keyof Capabilities,boolean>>
 negotiateWith?:Partial<Record<string,boolean>>
 [k:string]:unknown
}
export declare function registerAdapter(name:string,factory:(options:CreateOptions)=>EditorAPI,meta?:AdapterMeta):void
export declare function unregisterAdapter(name:string):boolean
export declare function listAdapters():({name:string}&AdapterMeta)[]
export declare function checkApiVersion(version:string):true
export declare function negotiateCapabilities(...capsList:(Partial<Record<string,boolean>>|undefined)[]):Record<string,boolean>
export declare function createEditor(name:string,options?:CreateOptions):EditorAPI