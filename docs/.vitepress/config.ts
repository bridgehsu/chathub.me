import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'ChatHub',
  description: '聚合 Telegram、Discord、WhatsApp 等聊天平台的多账号桌面客户端',
  lang: 'zh-CN',
  cleanUrls: true,
  lastUpdated: true,
  appearance: true,

  themeConfig: {
    logo: { light: '/logo-light.svg', dark: '/logo-dark.svg', alt: '' },
    siteTitle: 'ChatHub',

    nav: [
      { text: '功能', link: '/features' },
      { text: '平台', link: '/platforms' },
      { text: '使用指南', link: '/guide' },
      { text: '常见问题', link: '/faq' },
    ],

    sidebar: {
      '/features': [
        { text: '功能总览', link: '/features' },
        { text: '多账号管理', link: '/features#multi-account' },
        { text: '账号分组', link: '/features#groups' },
        { text: '代理', link: '/features#proxy' },
        { text: '多标签常驻', link: '/features#tabs' },
      ],
      '/platforms': [{ text: '支持的平台', link: '/platforms' }],
      '/guide': [
        { text: '快速开始', link: '/guide' },
        { text: '添加账号', link: '/guide#add-account' },
        { text: '配置代理', link: '/guide#proxy' },
        { text: '分组与整理', link: '/guide#groups' },
        { text: '标签与页面', link: '/guide#tabs' },
      ],
      '/faq': [{ text: '常见问题', link: '/faq' }],
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/bridgehsu/chathub.me' },
    ],

    footer: {
      message: '基于 Electron 构建 · 本地优先，数据不离开你的设备',
      copyright: 'Copyright © 2026 ChatHub',
    },
  },
});
