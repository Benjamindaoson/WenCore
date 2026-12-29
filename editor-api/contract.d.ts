// WenCore Editor API v1.0.0 — public contract (kernel-independent).
// Frontend (WorkBuddy) imports ONLY this surface + WenDoc IR; no kernel private API.

export interface WenDocNode { type: string; attrs?: Record<string, unknown>; content?: WenDocNode[]; text?: string; marks?: { type: string }[] }
export interface WenDoc { format: 1; id: string; rev: number; title: string; notes: string; body: { type: 'doc'; content: WenDocNode[] }; sources: unknown[]; loss: string }
export interface Capabilities { math: boolean; tables: boolean; images: boolean; lists: boolean; blockquote: boolean; code: boolean; undoRedo: boolean; selection: boolean; drag: boolean; annotations: boolean; pagination: boolean; crossRef: boolean; numbering: boolean; focusMode: boolean }
export interface Pos { block: number; offset: number }
export interface Selection { anchor: Pos; head: Pos }
export type EditorEvent = 'change' | 'input' | 'load' | 'meta' | 'reorder' | 'selection' | 'history'
export type Command = 'insertText' | 'insertMath' | 'insertImage' | 'insertTable' | 'heading' | 'mark' | 'moveBlock' | 'deleteBlock' | 'title' | 'undo' | 'redo'

export interface EditorAPI {
  readonly apiVersion: string
  capabilities(): Capabilities
  getDocument(): WenDoc
  loadDocument(doc: WenDoc): void
  execCommand(cmd: Command, args?: Record<string, unknown>): unknown
  insertText(t: string): void
  insertNode(node: WenDocNode): void
  insertMath(latex: string, display?: boolean): void
  insertImage(src: string, alt?: string): void
  insertTable(rows?: number, cols?: number): void
  setHeading(level: number): void
  applyMark(mark: string, on?: boolean): void
  moveBlock(from: number, to: number): void
  deleteBlock(index: number): void
  setTitle(t: string): void
  setNotes(t: string): void
  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
  getSelection(): Selection
  setSelection(sel: Selection): void
  getCursor(): Pos
  setCursor(block: number, offset?: number): void
  on(ev: EditorEvent, fn: (payload: unknown) => void): () => void
  destroy(): void
}

export declare const API_VERSION: string
export declare function createMockEditor(initial?: WenDoc): EditorAPI