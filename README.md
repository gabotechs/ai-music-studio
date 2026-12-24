<div align="center">

# AI Music Studio

**An AI-native, local music production studio powered by [Strudel](https://strudel.cc/).**

Write, live-edit, sample, record, render, and analyze music side by side with AI coding agents.

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Strudel](https://img.shields.io/badge/Strudel-1.3-FF6B6B?style=flat-square)](https://strudel.cc/)
[![Hono](https://img.shields.io/badge/Hono-Loopback_API-E36002?style=flat-square&logo=hono&logoColor=white)](https://hono.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)

</div>

---

## What is AI Music Studio?

**AI Music Studio** bridges AI coding agents and live browser-based music production. Instead of copy-pasting code into a web REPL or fighting audio permissions, your AI agent writes `.strudel` arrangements, chops or records local `.wav` samples, renders tracks offline, and analyzes the audio, while a dedicated local studio UI plays everything in real time with live waveforms, timeline visualization, and instant hot-reloading.

At the core of the studio is a built-in set of **agent skills** (`.agents/skills/`) that empower AI coding agents to write and edit `.strudel` code and live-update the playing music loop on the fly, turning music production into a seamless, real-time collaboration between you and your agent.

## Getting Started

Install the agent skills into your AI coding assistant:

```sh
npx skills add gabotechs/ai-music-studio
```

Then just ask your agent to install and launch AI Music Studio. It will handle the rest.
