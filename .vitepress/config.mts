import { defineConfig } from 'vitepress'
import container from 'markdown-it-container'

// 三层穿透容器 + 双栏目容器
function block(name: string, title: string) {
  return [
    container,
    name,
    {
      render(tokens: any[], idx: number) {
        return tokens[idx].nesting === 1
          ? `<div class="layer-block layer-${name}"><p class="layer-title">${title}</p>\n`
          : `</div>\n`
      }
    }
  ] as const
}

export default defineConfig({
  lang: 'zh-CN',
  title: '协程知识体系',
  description: '一份目标超越市面所有 Kotlin 协程书籍的讲解资料',
  srcDir: './docs',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    // Kotlin Playground：让代码块变成可运行的在线编辑器
    ['script', { src: 'https://unpkg.com/kotlin-playground@1/dist/playground.min.js', defer: '' }]
  ],

  markdown: {
    config(md) {
      md.use(...block('l1', 'L1 · 直觉层'))
      md.use(...block('l2', 'L2 · 机制层'))
      md.use(...block('l3', 'L3 · 本质层'))
      md.use(...block('myth', '误区解剖'))
      md.use(...block('interview', '面试视角'))
    }
  },

  themeConfig: {
    logo: '',
    nav: [
      { text: '首页', link: '/' },
      { text: '地基 (1-3)', link: '/ch01-why-coroutines' },
      { text: '结构 (4-7)', link: '/ch04-structured-concurrency' },
      { text: '通信 (8-10)', link: '/ch08-channel' },
      { text: '实战与内功 (11-14)', link: '/ch11-concurrency-safety' },
      { text: '附录', link: '/appendix-a-cheatsheet' }
    ],

    sidebar: [
      {
        text: '第一部分 · 地基',
        items: [
          { text: '第 1 章 为什么需要协程', link: '/ch01-why-coroutines' },
          { text: '第 2 章 第一个协程', link: '/ch02-first-coroutine' },
          { text: '第 3 章 挂起的本质', link: '/ch03-suspension' }
        ]
      },
      {
        text: '第二部分 · 结构',
        items: [
          { text: '第 4 章 结构化并发', link: '/ch04-structured-concurrency' },
          { text: '第 5 章 协程上下文与 Job', link: '/ch05-context-and-job' },
          { text: '第 6 章 调度器', link: '/ch06-dispatchers' },
          { text: '第 7 章 取消与异常', link: '/ch07-cancellation-exception' }
        ]
      },
      {
        text: '第三部分 · 通信',
        items: [
          { text: '第 8 章 Channel', link: '/ch08-channel' },
          { text: '第 9 章 Flow', link: '/ch09-flow' },
          { text: '第 10 章 StateFlow 与 SharedFlow', link: '/ch10-stateflow-sharedflow' }
        ]
      },
      {
        text: '第四部分 · 实战与内功',
        items: [
          { text: '第 11 章 并发安全', link: '/ch11-concurrency-safety' },
          { text: '第 12 章 Android 实战', link: '/ch12-android-practice' },
          { text: '第 13 章 测试、调试与性能', link: '/ch13-testing-debugging' },
          { text: '第 14 章 高级专题', link: '/ch14-advanced' },
          { text: '第 15 章 综合实战：搜索页', link: '/ch15-search-page' }
        ]
      },
      {
        text: '附录',
        items: [
          { text: 'A · 速查表', link: '/appendix-a-cheatsheet' },
          { text: 'B · 源码导航图', link: '/appendix-b-source-map' },
          { text: 'C · 版本变迁', link: '/appendix-c-history' }
        ]
      }
    ],

    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索', buttonAriaLabel: '搜索' },
          modal: {
            noResultsText: '没有找到结果',
            resetButtonTitle: '清除',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' }
          }
        }
      }
    },

    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一章', next: '下一章' },
    lastUpdatedText: '最后更新',
    returnToTopLabel: '回到顶部',
    darkModeSwitchLabel: '外观'
  }
})
