import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'ChatDB',
  description: '多平台翻译客服工作台',
  cleanUrls: true,
  lastUpdated: true,
  markdown: {
    html: false
  },
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: '指南', link: '/guide/getting-started' },
      { text: '架构', link: '/guide/architecture' },
      { text: '模块', link: '/reference/modules' },
      { text: '贡献', link: '/guide/contributing' },
      { text: 'Gitea CI', link: '/guide/gitea-ci' }
    ],
    search: {
      provider: 'local'
    },
    sidebar: [
      {
        text: '项目说明',
        items: [
          { text: '项目概览', link: '/' },
          { text: '快速开始', link: '/guide/getting-started' },
          { text: '工程架构', link: '/guide/architecture' },
          { text: '开源贡献', link: '/guide/contributing' },
          { text: 'Gitea CI', link: '/guide/gitea-ci' }
        ]
      },
      {
        text: '参考',
        items: [
          { text: '模块说明', link: '/reference/modules' },
          { text: '常用命令', link: '/reference/commands' }
        ]
      }
    ],
    footer: {
      message: 'Released as an open source project.',
      copyright: 'Copyright © ChatDB contributors'
    }
  }
});
