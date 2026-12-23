/// <reference types="vite/client" />
declare module '@strudel/web';
declare module '@strudel/transpiler';
declare module 'monaco-vim' {
  import type * as monaco from 'monaco-editor';
  export interface VimModeInstance {
    dispose(): void;
  }
  export const VimMode: {
    Vim: {
      defineEx(name: string, shortName: string, fn: () => void): void;
      defineAction(name: string, fn: () => void): void;
      map(lhs: string, rhs: string, context?: string): void;
      mapCommand(
        keys: string,
        type: string,
        name: string,
        args?: Record<string, unknown>,
        extra?: Record<string, unknown>,
      ): void;
    };
  };
  export function initVimMode(
    editor: monaco.editor.IStandaloneCodeEditor,
    statusNode?: HTMLElement | null,
  ): VimModeInstance;
}
