<script setup lang="ts">
const platforms = [
  { name: 'Telegram', color: '#229ED9', site: 'web.telegram.org' },
  { name: 'Discord', color: '#5865F2', site: 'discord.com/app' },
  { name: 'WhatsApp', color: '#25D366', site: 'web.whatsapp.com' },
];

const faqs = [
  {
    q: '登录状态会保存吗？',
    a: '会。每个账号使用独立的持久化会话，重启应用后不用重新登录。关闭标签只销毁页面，登录状态仍保留。',
  },
  {
    q: '代理不可用时会改用本机网络吗？',
    a: '不会。页面会提示连接失败，可以修改代理或重试，避免真实 IP 泄漏。',
  },
  {
    q: '切换账号会重新加载页面吗？',
    a: '不会。每个已打开的标签都会在后台保持运行，切换时直接显示，消息也会继续接收。',
  },
];
</script>

<template>
  <div class="ch">
    <section class="ch-hero">
      <div class="ch-hero-inner">
        <div class="ch-badge-row">
          <span class="ch-badge">桌面端</span>
          <span class="ch-badge">本地优先</span>
          <span class="ch-badge">多平台聚合</span>
        </div>
        <h1 class="ch-title">
          一个窗口，<br />管理<span class="ch-grad">所有聊天</span>
        </h1>
        <p class="ch-tagline">
          聚合 Telegram、Discord、WhatsApp 的网页版。多账号、多分组、独立代理，每个登录环境互不影响。
        </p>
        <div class="ch-actions">
          <a class="ch-btn ch-btn-primary" href="/guide">开始使用</a>
          <a class="ch-btn ch-btn-ghost" href="/features">了解功能</a>
        </div>
        <p class="ch-hero-note">账号和会话保存在本机</p>

        <div class="ch-shot" aria-hidden="true">
          <div class="ch-shot-bar">
            <i></i><i></i><i></i>
            <span>ChatHub</span>
            <em class="ch-shot-tab on">工作号</em>
            <em class="ch-shot-tab">客服 A</em>
          </div>
          <div class="ch-shot-body">
            <div class="ch-shot-rail">
              <b style="--c:#229ED9"></b><b style="--c:#5865F2"></b><b style="--c:#25D366"></b>
            </div>
            <div class="ch-shot-list">
              <div class="ch-shot-group">售前组</div>
              <div class="ch-shot-item on"><i></i>工作号</div>
              <div class="ch-shot-group">未分组</div>
              <div class="ch-shot-item"><i></i>个人号</div>
            </div>
            <div class="ch-shot-chat">
              <div class="ch-shot-msg them">在吗？</div>
              <div class="ch-shot-msg me">在的，有什么事？</div>
              <div class="ch-shot-msg them">明天的会议改到下午三点</div>
            </div>
            <div class="ch-shot-tools">
              <b></b><b></b><b></b>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="ch-section">
      <p class="ch-kicker">平台</p>
      <h2 class="ch-h2">三个平台的官方网页版</h2>
      <p class="ch-lead ch-center">
        ChatHub 打开的是各平台自己的网页版，登录方式与官网一致。每个账号的会话互相隔离。
      </p>
      <div class="ch-platforms">
        <div v-for="item in platforms" :key="item.name" class="ch-plat-group">
          <h3>{{ item.name }}</h3>
          <ul>
            <li><span class="dot" :style="{ '--c': item.color }"></span>{{ item.site }}</li>
            <li><span class="dot" :style="{ '--c': item.color }"></span>可添加多个账号</li>
          </ul>
        </div>
      </div>
    </section>

    <section class="ch-section ch-split">
      <div>
        <p class="ch-kicker">为什么需要</p>
        <h2 class="ch-h2">多个账号不必挤在同一个浏览器里</h2>
        <p class="ch-lead">
          网页版通常只保持一个登录。ChatHub 为每个账号单独开会话，并可以分别走不同的代理。
        </p>
      </div>
      <ul class="ch-pain">
        <li>
          <b>登录互不影响</b>
          <span>Cookie 和本地存储按账号分开，退出一个账号不会清掉另一个。</span>
        </li>
        <li>
          <b>按分组整理</b>
          <span>每个平台下自建分组，工作号和私人号可以分开看。</span>
        </li>
        <li>
          <b>代理失败不回落</b>
          <span>账号启用代理后，代理不可用时不会改走本机网络。</span>
        </li>
      </ul>
    </section>

    <section class="ch-section">
      <p class="ch-kicker">使用流程</p>
      <h2 class="ch-h2">从安装到开始聊天</h2>
      <ol class="ch-steps">
        <li>
          <div>
            <b>安装并启动</b>
            <span>在项目目录执行 <code>npm install</code> 和 <code>npm run dev</code>。</span>
          </div>
        </li>
        <li>
          <div>
            <b>新建分组和账号</b>
            <span>选择平台，先建分组，再在分组里新建账号。需要时打开代理。</span>
          </div>
        </li>
        <li>
          <div>
            <b>登录平台</b>
            <span>按网页版的官方流程扫码或输入账号。之后切换标签不会重新加载。</span>
          </div>
        </li>
      </ol>
      <p class="ch-more"><a href="/guide">查看完整使用指南</a></p>
    </section>

    <section class="ch-local">
      <p class="ch-kicker">本地优先</p>
      <h2 class="ch-h2">数据留在这台电脑上</h2>
      <ul class="ch-local-list">
        <li>账号、分组和代理配置保存在本机数据库，代理密码经系统加密。</li>
        <li>各账号的网页登录状态保存在各自的会话目录里。</li>
        <li>ChatHub 本身不提供云端账号，也不把这些数据上传到服务器。</li>
      </ul>
    </section>

    <section class="ch-section">
      <p class="ch-kicker">常见问题</p>
      <h2 class="ch-h2">开始使用前</h2>
      <div class="ch-faq">
        <details v-for="item in faqs" :key="item.q">
          <summary>{{ item.q }}</summary>
          <p>{{ item.a }}</p>
        </details>
      </div>
      <p class="ch-more"><a href="/faq">查看全部常见问题</a></p>
    </section>

    <section class="ch-cta">
      <h2>在一个窗口里管理这些聊天</h2>
      <p>先添加一个账号，登录对应平台的网页版。</p>
      <div class="ch-actions">
        <a class="ch-btn ch-btn-primary" href="/guide">开始使用</a>
        <a class="ch-btn ch-btn-ghost" href="/platforms">支持的平台</a>
      </div>
    </section>
  </div>
</template>
