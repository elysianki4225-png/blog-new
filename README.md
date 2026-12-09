# 我的博客

一个轻量级、隐私优先的个人博客系统，支持自动 HTTPS、Telegram 存储、Material 3 UI。

## 特性

- **全自动部署**：一键脚本，自动检测系统并优化 (Debian 11/13、Ubuntu 22/24/26、Rocky/RHEL/CentOS/AlmaLinux 8/9)
- **自动 HTTPS**：Let's Encrypt 证书 + 自签名备用方案
- **智能域名**：自定义域名或自动分配 (随机前缀 + IP + nip.io)
- **防火墙自动放行**：自动检测 firewalld/ufw/iptables 并开放 80/443
- **SELinux 兼容**：RHEL 系自动设置安全策略
- **隐私保护**：管理员仅可见脱敏 IP (如 192.168.1.*)，48h 日志留存
- **IP 封禁**：支持 IPv4/IPv6/CIDR 段，批量管理，恶意请求自动检测
- **Telegram 存储**：备忘录、视频不落盘，直接存到 TG Bot
- **图片代理**：t.me 图片通过 VPS 中转，国内用户可正常访问
- **Material 3 UI**：Google 风格设计，暗色/亮色切换，响应式布局
- **极速搜索**：FTS5 全文索引，上万篇博客毫秒级搜索
- **零依赖**：仅使用 Node.js 内置模块，无 npm 包

## 快速开始

```bash
# 下载脚本 (如更新后内容未变化，加 ?t=$(date +%s) 绕过 CDN 缓存)
curl -fsSL https://raw.githubusercontent.com/elysianki4225-png/blog-new/main/install.sh -o install.sh
chmod +x install.sh

# 运行安装
sudo ./install.sh
```

安装完成后会打印博客和管理后台的 URL。

## 支持的操作系统

脚本会自动检测系统并执行相应优化：

| 系统 | 版本 | 包管理器 | 特殊处理 |
|------|------|---------|---------|
| Debian | 11, 12, 13 | apt | ufw 自动放行 |
| Ubuntu | 22.04, 24.04, 26.04 | apt | ufw 自动放行 |
| Rocky Linux | 8.x, 9.x | dnf/yum | EPEL, firewalld, SELinux |
| RHEL | 8.x, 9.x | dnf/yum | EPEL, firewalld, SELinux |
| CentOS | 8.x, 9.x | dnf/yum | EPEL, firewalld, SELinux |
| AlmaLinux | 8.x, 9.x | dnf/yum | EPEL, firewalld, SELinux |

**自动检测与优化：**
- 自动识别系统家族 (debian / rhel)
- 自动安装缺失依赖 (xz, socat, cron 等)
- 自动处理防火墙 (firewalld / ufw / iptables)
- 自动处理 SELinux (RHEL 系)
- 自动安装 EPEL (Rocky 8)
- 自动启用 crond (RHEL 系默认不启动)

## 部署说明

### 自定义域名模式

1. 将域名 DNS A 记录指向你的 VPS IP
2. 运行安装脚本，选择"自定义域名"
3. 输入博客域名 (如 `blog.example.com`)
4. 脚本会自动申请 Let's Encrypt 证书

### 自动域名模式 (nip.io)

1. 运行安装脚本，选择"自动分配"
2. 脚本会生成 `blog.<随机>.<IP>.nip.io` 格式的域名
3. 使用自签名证书 (浏览器会提示不安全)

## 架构

```
app/
├── server.js         # 主服务器 (HTTP/HTTPS/SNI/ACME)
├── blog_routes.js    # 用户端路由
├── admin_routes.js   # 管理端路由
├── views.js          # 服务端渲染视图
├── db.js             # SQLite 数据库 (node:sqlite)
├── ipsec.js          # IP 安全、封禁、威胁检测
├── search.js         # FTS5 全文搜索
├── md.js             # Markdown 渲染器
├── tg.js             # Telegram Bot API
├── util.js           # 工具函数
└── static/
    ├── style.css     # Material 3 样式
    ├── blog.js       # 用户端脚本
    └── admin.js      # 管理端脚本
```

### 技术栈

- **后端**: Node.js 24 (内置 `node:sqlite` + FTS5)
- **前端**: 原生 JS + CSS，无框架
- **存储**: SQLite (WAL 模式) + Telegram Bot
- **证书**: acme.sh + Let's Encrypt
- **部署**: systemd + 自动热重载

## 管理功能

### 博客管理
- 写博客 (Markdown 支持)
- 全文搜索 (毫秒级)
- 批量删除/发布/草稿

### 账号管理
- 批量创建账号
- 启用/禁用账号
- 重置密码

### IP 安全
- 查看访问日志 (48h)
- 手动封禁 IP/段
- 恶意请求自动标记
- 一键封禁可疑 IP

### 系统设置
- Telegram Bot 绑定
- 站点名称/描述
- 证书热重载

## 隐私设计

1. **IP 脱敏**：管理员只能看到 `192.168.1.*` 格式，完整 IP 仅服务端日志
2. **日志留存**：仅保留 48h，自动清理
3. **Telegram 存储**：敏感内容 (备忘录/视频) 不落盘
4. **无第三方依赖**：零 npm 包，减少供应链风险

## 性能

- 5000 篇博客搜索 < 10ms
- 首页加载 < 50ms
- 内存占用 < 100MB
- 磁盘占用 < 50MB (不含媒体)

## 管理命令

```bash
# 查看日志
sudo journalctl -u myblog -f

# 重启服务
sudo systemctl restart myblog

# 停止服务
sudo systemctl stop myblog

# 手动续期证书
sudo /root/.acme.sh/acme.sh --cron

# 查看数据
ls -lh /opt/myblog/data/
```

## 开发

```bash
# 本地运行 (HTTP only)
PORT_HTTP=8080 PORT_HTTPS=0 DATA_DIR=./data-dev node app/server.js

# 指定域名
BLOG_HOST=localhost ADMIN_HOST=admin.localhost PORT_HTTP=8080 PORT_HTTPS=0 DATA_DIR=./data-dev node app/server.js
```

## 许可

MIT
