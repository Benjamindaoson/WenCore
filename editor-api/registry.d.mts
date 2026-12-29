// ESM 扩展名映射：moduleResolution:"Bundler" 下 import '../editor-api/registry.mjs'
// 需要同名 .d.mts 才能取得类型。声明本体仍在 registry.d.ts（Editor API v1.0.0），
// 此文件不新增/修改任何契约，仅把已有声明暴露给 .mjs 导入路径。
export * from './registry'