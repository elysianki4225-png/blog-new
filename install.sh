#!/usr/bin/env bash
# 我的博客 - 一键部署脚本
# 支持: Debian 11/13, Ubuntu 22/26, Rocky Linux 8/9
# 全自动: HTTPS 证书, IP 检测, 随机域名或自定义域名

set -euo pipefail

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; }
info() { echo -e "${CYAN}[i]${NC} $1"; }

# 安全读取用户输入：
# - 交互终端：正常 read；EOF/回车直接回退默认
# - 非交互(管道/重定向/Web SSH 等)：超时后回退默认
# - 任意情况下都不会因 set -e 导致脚本退出
prompt_input() {
  local __prompt="$1" __default="$2" __val=""
  if [ -t 0 ]; then
    read -r -p "$__prompt" __val 2>/dev/null || true
  else
    read -r -t 15 -p "$__prompt" __val 2>/dev/null || true
  fi
  [ -z "$__val" ] && __val="$__default"
  printf '%s' "$__val"
}

# ========== 检查 root ==========
if [ "$EUID" -ne 0 ]; then
  err "请使用 root 或 sudo 运行此脚本"
  exit 1
fi

# ========== 检查操作系统 ==========
if [ ! -f /etc/os-release ]; then
  err "无法识别操作系统 (缺少 /etc/os-release)"
  exit 1
fi

source /etc/os-release
OS_ID="${ID,,}"          # 小写
OS_VERSION="$VERSION_ID"
OS_NAME="${PRETTY_NAME:-$ID $OS_VERSION}"

# 自动检测系统家族
OS_FAMILY=""
PKG_MGR=""
OS_MAJOR=""

detect_os() {
  case "$OS_ID" in
    debian)
      OS_FAMILY="debian"
      PKG_MGR="apt"
      OS_MAJOR="${OS_VERSION%%.*}"
      case "$OS_MAJOR" in
        11|13) ;;
        12) warn "Debian 12 未明确测试但可能兼容";;
        *) err "仅支持 Debian 11/13，当前版本: $OS_VERSION"; exit 1;;
      esac
      ;;
    ubuntu)
      OS_FAMILY="debian"
      PKG_MGR="apt"
      case "$OS_VERSION" in
        22.04|24.04|26.04) ;;
        *) err "仅支持 Ubuntu 22.04/24.04/26.04，当前版本: $OS_VERSION"; exit 1;;
      esac
      ;;
    rocky|rhel|centos|almalinux|cloudlinux|ol)
      OS_FAMILY="rhel"
      OS_MAJOR="${OS_VERSION%%.*}"
      case "$OS_MAJOR" in
        8|9) ;;
        *) err "仅支持 RHEL 系 8 或 9，当前版本: $OS_VERSION"; exit 1;;
      esac
      if command -v dnf &>/dev/null; then
        PKG_MGR="dnf"
      else
        PKG_MGR="yum"
      fi
      ;;
    *)
      err "不支持的操作系统: $OS_ID"
      err "支持: Debian 11/13, Ubuntu 22/24/26, Rocky/RHEL/CentOS/AlmaLinux 8/9"
      exit 1
      ;;
  esac

  log "检测到: ${CYAN}$OS_NAME${NC}"
  info "系统家族: $OS_FAMILY | 包管理器: $PKG_MGR | 主版本: $OS_MAJOR"
}

detect_os

# ========== 全局路径 (快照函数需要) ==========
NODE_DIR="/opt/nodejs"
DEPLOY_DIR="/opt/myblog"

# ========== 安装前快照 ==========
SNAP_DIR="/var/log/myblog"
PRE_SNAP="$SNAP_DIR/pre-install-snapshot.log"
POST_SNAP="$SNAP_DIR/post-install-snapshot.log"

create_pre_snapshot() {
  log "创建安装前快照..."
  mkdir -p "$SNAP_DIR"
  {
    echo "# MyBlog 安装前快照"
    echo "# 时间: $(date '+%Y-%m-%d %H:%M:%S')"
    echo "# 主机: $(hostname)"
    echo "# 系统: $OS_NAME"
    echo
    echo "# --- packages ---"
    if command -v rpm &>/dev/null; then rpm -qa --qf '%{NAME}\n' 2>/dev/null | sort
    elif command -v dpkg &>/dev/null; then dpkg -l 2>/dev/null | awk '$1=="ii"{print $2}' | sort
    fi
    echo
    echo "# --- systemd_units ---"
    systemctl list-unit-files --type=service 2>/dev/null | grep -iE "myblog|acme" || true
    echo
    echo "# --- cron ---"
    crontab -l 2>/dev/null || echo "# (empty)"
    echo
    echo "# --- firewall ---"
    command -v firewall-cmd &>/dev/null && firewall-cmd --list-all 2>/dev/null | grep -E "services|ports" || true
    command -v ufw &>/dev/null && ufw status 2>/dev/null | grep -v "Status:" || true
    echo
    echo "# --- nodejs ---"
    ls -la "$NODE_DIR/bin/" 2>/dev/null || echo "# (not installed)"
    echo
    echo "# --- myblog_dir ---"
    ls "$DEPLOY_DIR/" 2>/dev/null || echo "# (not installed)"
    echo
    echo "# --- acme ---"
    ls /root/.acme.sh/ 2>/dev/null | head -5 || echo "# (not installed)"
  } > "$PRE_SNAP"
  log "安装前快照: $PRE_SNAP ($(wc -l < "$PRE_SNAP") 行)"
}

create_pre_snapshot

# ========== 系统级优化 ==========

# ---------- RHEL 系特殊处理 ----------
setup_rhel() {
  # 1. 安装 EPEL (Rocky 8 的 socat 等包在 EPEL 里)
  if [ "$OS_MAJOR" = "8" ]; then
    if ! rpm -q epel-release &>/dev/null; then
      info "安装 EPEL 仓库 (Rocky 8 需要)..."
      $PKG_MGR install -y -q epel-release 2>/dev/null || \
        dnf install -y -q https://dl.fedoraproject.org/pub/epel/epel-release-latest-8.noarch.rpm 2>/dev/null || true
      $PKG_MGR makecache -q 2>/dev/null || true
    fi
  fi

  # 2. 安装 xz (解压 Node.js tarball 需要)
  if ! command -v xz &>/dev/null; then
    info "安装 xz (解压 Node.js 需要)..."
    $PKG_MGR install -y -q xz 2>/dev/null || true
  fi

  # 3. SELinux 处理
  if command -v getenforce &>/dev/null; then
    SELINUX_STATUS=$(getenforce 2>/dev/null || echo "Disabled")
    if [ "$SELINUX_STATUS" = "Enforcing" ]; then
      warn "检测到 SELinux 为 Enforcing 模式"
      info "设置 SELinux 策略允许博客服务运行..."
      # 允许 node 绑定网络端口
      if command -v setsebool &>/dev/null; then
        setsebool -P httpd_can_network_connect 1 2>/dev/null || true
      fi
      # 为数据目录设置上下文
      if command -v semanage &>/dev/null; then
        semanage fcontext -a -t httpd_var_lib_t "/opt/myblog/data(/.*)?" 2>/dev/null || true
        restorecon -Rv /opt/myblog/data 2>/dev/null || true
      fi
      # 允许绑定 80/443 端口
      if command -v semanage &>/dev/null; then
        semanage port -a -t http_port_t -p tcp 443 2>/dev/null || true
      fi
    fi
  fi

  # 4. Firewalld 处理
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    warn "检测到 firewalld 正在运行"
    info "开放 HTTP (80) 和 HTTPS (443) 端口..."
    firewall-cmd --permanent --add-service=http  2>/dev/null || true
    firewall-cmd --permanent --add-service=https 2>/dev/null || true
    firewall-cmd --reload 2>/dev/null || true
    log "防火墙已放行 80/443"
  else
    # 检查 iptables 是否有规则阻塞
    if command -v iptables &>/dev/null; then
      info "检查 iptables 规则..."
      # 如果没有 DROP 规则就不需要操作
      if iptables -L INPUT -n 2>/dev/null | grep -q "DROP"; then
        warn "检测到 iptables DROP 规则，开放 80/443..."
        iptables -I INPUT -p tcp --dport 80  -j ACCEPT 2>/dev/null || true
        iptables -I INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || true
      fi
    fi
  fi
}

# ---------- Debian 系特殊处理 ----------
setup_debian() {
  # 检查 ufw
  if command -v ufw &>/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
    warn "检测到 ufw 防火墙正在运行"
    info "开放 80/443 端口..."
    ufw allow 80/tcp  2>/dev/null || true
    ufw allow 443/tcp 2>/dev/null || true
    log "ufw 已放行 80/443"
  fi
}

# ========== 安装依赖 ==========
install_deps() {
  log "安装系统依赖..."

  if [ "$PKG_MGR" = "apt" ]; then
    apt-get update -qq
    # netcat 在 Debian/Ubuntu 是虚拟包，明确用 netcat-openbsd
    # tar 在部分最小化安装中可能缺失
    apt-get install -y -qq curl git openssl socat ca-certificates \
      netcat-openbsd xz-utils cron tar gzip > /dev/null
  else
    # RHEL 系: nmap-ncat 是 netcat 的替代
    # tar/gzip 在 Rocky/CentOS 最小化安装中可能缺失
    local pkgs="curl git openssl socat ca-certificates nmap-ncat cronie tar gzip xz"
    $PKG_MGR install -y -q $pkgs 2>/dev/null || \
      yum install -y -q $pkgs 2>/dev/null || true

    # 确保 crond 运行 (RHEL 系默认不启动)
    systemctl enable --now crond 2>/dev/null || true
  fi

  # 验证关键工具
  for cmd in curl git openssl tar; do
    if ! command -v "$cmd" &>/dev/null; then
      err "缺少关键工具: $cmd，请手动安装"
      exit 1
    fi
  done
  log "系统依赖安装完成"
}

# 按系统执行优化
if [ "$OS_FAMILY" = "rhel" ]; then
  setup_rhel
else
  setup_debian
fi

install_deps

# ========== Node.js ==========
NODE_VERSION="24.14.0"

install_node() {
  if [ -x "$NODE_DIR/bin/node" ]; then
    local cur_ver
    cur_ver=$("$NODE_DIR/bin/node" --version 2>/dev/null || echo "unknown")
    log "Node.js 已存在: $cur_ver"
    return
  fi

  log "安装 Node.js $NODE_VERSION..."
  mkdir -p "$NODE_DIR"

  local arch
  arch=$(uname -m)
  local node_arch
  case "$arch" in
    x86_64)  node_arch="x64";;
    aarch64) node_arch="arm64";;
    armv7l)  node_arch="armv7l";;
    *) err "不支持的 CPU 架构: $arch"; exit 1;;
  esac

  local url="https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"
  info "下载: $url"

  local tmp_tar="/tmp/node.tar.xz"
  if ! curl -fsSL "$url" -o "$tmp_tar"; then
    err "下载 Node.js 失败"
    exit 1
  fi

  tar -xJ --strip-components=1 -C "$NODE_DIR" -f "$tmp_tar"
  rm -f "$tmp_tar"

  # 验证
  if ! "$NODE_DIR/bin/node" --version &>/dev/null; then
    err "Node.js 安装验证失败"
    exit 1
  fi
  log "Node.js $($NODE_DIR/bin/node --version) 安装成功"
}

install_node
export PATH="$NODE_DIR/bin:$PATH"

# ========== 检测公网 IP ==========
detect_ip() {
  # log/err 输出到 stderr，只有纯 IP 输出到 stdout 供 $() 捕获
  log "检测公网 IP..." >&2
  local ip=""
  for svc in "https://api.ipify.org" "https://ifconfig.me" "https://icanhazip.com" "https://ip.sb"; do
    ip=$(curl -fs --max-time 5 "$svc" 2>/dev/null || true)
    if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      break
    fi
  done
  if [ -z "$ip" ]; then
    err "无法检测公网 IP，请检查网络连接" >&2
    exit 1
  fi
  log "公网 IP: $ip" >&2
  echo "$ip"
}

PUBLIC_IP=$(detect_ip)

# ========== 域名选择 ==========
choose_domain() {
  echo
  echo "  域名模式:"
  echo "    1) 自动分配 (随机前缀 + IP + nip.io)"
  echo "    2) 自定义域名 (需要 DNS 已指向 $PUBLIC_IP)"
  echo
  # 安全读取：回车/EOF/超时均回退默认，不会因为 set -e 退出脚本
  DOMAIN_MODE=$(prompt_input "  输入选项 [1/2] (默认 1): " "1")

  if [ "$DOMAIN_MODE" = "2" ]; then
    BLOG_DOMAIN=$(prompt_input "  请输入博客域名 (例如 blog.example.com): " "")
    if [ -z "$BLOG_DOMAIN" ]; then
      err "域名不能为空"
      exit 1
    fi
    ADMIN_DOMAIN="admin.$BLOG_DOMAIN"
    DOMAIN_MODE_CUSTOM=1
    log "博客: $BLOG_DOMAIN"
    log "管理: $ADMIN_DOMAIN"
  else
    local prefix
    # 注意：head -c 6 会提前关闭管道导致 tr 收到 SIGPIPE(141)，
    # 在 set -o pipefail 下会让整条管道返回 141 并触发 set -e 退出脚本，
    # 因此用 || true 兜底，并用 2>/dev/null 屏蔽 broken pipe 提示
    prefix=$(LC_ALL=C tr -dc 'a-z0-9' < /dev/urandom 2>/dev/null | head -c 6) || true
    local ip_dashed
    ip_dashed=$(echo "$PUBLIC_IP" | tr '.' '-')
    BLOG_DOMAIN="blog.${prefix}.${ip_dashed}.nip.io"
    ADMIN_DOMAIN="admin.${prefix}.${ip_dashed}.nip.io"
    DOMAIN_MODE_CUSTOM=0
    log "自动分配域名:"
    info "  博客: $BLOG_DOMAIN"
    info "  管理: $ADMIN_DOMAIN"
  fi
}

choose_domain

# ========== 部署 ==========
DATA_DIR="$DEPLOY_DIR/data"
mkdir -p "$DEPLOY_DIR" "$DATA_DIR"

# 确定源码路径: 优先脚本同目录的 app/，其次从 GitHub 下载
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
deploy_app() {
  log "部署应用..."

  if [ -d "$SCRIPT_DIR/app" ]; then
    # 脚本和应用代码在同一目录
    info "从本地 $SCRIPT_DIR/app 部署"
    cp -r "$SCRIPT_DIR/app/"* "$DEPLOY_DIR/"
  else
    # 从 GitHub 下载
    info "从 GitHub 下载最新代码..."
    local tmp_dir="/tmp/myblog-deploy-$$"
    mkdir -p "$tmp_dir"
    if ! curl -fsSL "https://github.com/elysianki4225-png/blog-new/archive/refs/heads/main.tar.gz" \
        -o "$tmp_dir/repo.tar.gz"; then
      err "下载代码失败"
      rm -rf "$tmp_dir"
      exit 1
    fi
    tar -xz --strip-components=1 -C "$tmp_dir" -f "$tmp_dir/repo.tar.gz"
    if [ -d "$tmp_dir/app" ]; then
      cp -r "$tmp_dir/app/"* "$DEPLOY_DIR/"
    else
      err "下载的代码中找不到 app/ 目录"
      rm -rf "$tmp_dir"
      exit 1
    fi
    rm -rf "$tmp_dir"
  fi

  cd "$DEPLOY_DIR"
  # 确保 server.js 存在
  if [ ! -f "$DEPLOY_DIR/server.js" ]; then
    err "部署失败: server.js 不存在"
    exit 1
  fi
  log "应用已部署到 $DEPLOY_DIR"
}

deploy_app

# ========== 安装 l-ui 管理工具 ==========
install_lui() {
  log "安装管理工具 l-ui..."

  local lui_src="$SCRIPT_DIR/l-ui.sh"

  if [ -f "$lui_src" ]; then
    cp "$lui_src" /usr/local/bin/l-ui
  else
    # 从 GitHub 下载
    info "从 GitHub 下载 l-ui..."
    curl -fsSL "https://raw.githubusercontent.com/elysianki4225-png/blog-new/main/l-ui.sh" \
      -o /usr/local/bin/l-ui 2>/dev/null || true
  fi

  if [ -f /usr/local/bin/l-ui ]; then
    chmod +x /usr/local/bin/l-ui

    # 创建所有大小写组合的符号链接 (l, u, i 三个字母 = 2^3 = 8 种组合)
    local variants=(
      "l-uI" "l-Ui" "l-UI"
      "L-ui" "L-uI" "L-Ui" "L-UI"
    )
    for v in "${variants[@]}"; do
      ln -sf /usr/local/bin/l-ui "/usr/local/bin/$v" 2>/dev/null || true
    done
    log "l-ui 已安装 (含大小写变体: ${#variants[@]} 个链接)"
  else
    warn "l-ui 安装失败 (不影响博客运行)"
  fi
}

install_lui

# ========== systemd 服务 ==========
setup_service() {
  log "配置 systemd 服务..."

  # 如果已经存在，先停止
  if systemctl is-active --quiet myblog 2>/dev/null; then
    systemctl stop myblog 2>/dev/null || true
  fi

  cat > /etc/systemd/system/myblog.service <<EOF
[Unit]
Description=My Blog Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=$DEPLOY_DIR
Environment=NODE_ENV=production
Environment=DATA_DIR=$DATA_DIR
Environment=PORT_HTTP=80
Environment=PORT_HTTPS=443
Environment=BLOG_HOST=$BLOG_DOMAIN
Environment=ADMIN_HOST=$ADMIN_DOMAIN
ExecStart=$NODE_DIR/bin/node server.js
Restart=on-failure
RestartSec=10
AmbientCapabilities=CAP_NET_BIND_SERVICE
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable myblog

  log "启动服务..."
  systemctl start myblog
  sleep 2

  if ! systemctl is-active --quiet myblog; then
    err "服务启动失败，最近日志:"
    journalctl -u myblog -n 30 --no-pager
    exit 1
  fi
  log "服务已启动"
}

setup_service

# ========== 证书 ==========
setup_certs() {
  log "安装 acme.sh..."
  cd /root

  if [ ! -d "/root/.acme.sh" ]; then
    curl -fsSL https://get.acme.sh | sh -s email=admin@"$BLOG_DOMAIN"
  fi

  local ACME_SH="/root/.acme.sh/acme.sh"
  local WEBROOT="$DATA_DIR/acme-webroot"
  mkdir -p "$WEBROOT"

  if [ "$DOMAIN_MODE_CUSTOM" = "1" ]; then
    log "申请 Let's Encrypt 证书..."

    local CERT_BLOG_OK=0 CERT_ADMIN_OK=0

    # 博客证书
    if $ACME_SH --issue -d "$BLOG_DOMAIN" --webroot "$WEBROOT" --force 2>/dev/null; then
      CERT_BLOG_OK=1
    else
      warn "博客证书申请失败 (DNS 是否已生效？)"
    fi

    # 管理证书
    if $ACME_SH --issue -d "$ADMIN_DOMAIN" --webroot "$WEBROOT" --force 2>/dev/null; then
      CERT_ADMIN_OK=1
    else
      warn "管理证书申请失败"
    fi

    if [ "$CERT_BLOG_OK" = "1" ] && [ "$CERT_ADMIN_OK" = "1" ]; then
      log "安装证书..."

      mkdir -p "$DATA_DIR/certs/blog"
      $ACME_SH --install-cert -d "$BLOG_DOMAIN" \
        --key-file       "$DATA_DIR/certs/blog/privkey.pem" \
        --fullchain-file "$DATA_DIR/certs/blog/fullchain.pem" \
        --ca-file        "$DATA_DIR/certs/blog/chain.pem"

      mkdir -p "$DATA_DIR/certs/admin"
      $ACME_SH --install-cert -d "$ADMIN_DOMAIN" \
        --key-file       "$DATA_DIR/certs/admin/privkey.pem" \
        --fullchain-file "$DATA_DIR/certs/admin/fullchain.pem" \
        --ca-file        "$DATA_DIR/certs/admin/chain.pem"

      systemctl kill -s USR1 myblog
      sleep 1
      log "Let's Encrypt 证书已生效"
    else
      warn "使用自签名证书 (浏览器会提示不安全)"
    fi

    # 自动续期
    if [ "$CERT_BLOG_OK" = "1" ]; then
      log "配置证书自动续期..."
      (crontab -l 2>/dev/null | grep -v "acme.sh --cron"; echo "0 0 * * * $ACME_SH --cron --home /root/.acme.sh > /dev/null") | crontab -
    fi
  else
    log "nip.io 域名使用自签名证书 (无法申请 Let's Encrypt)"
    warn "浏览器会提示不安全，这是正常的"
  fi
}

setup_certs

# ========== 最终检查 ==========
final_check() {
  log "验证服务状态..."

  # 检查端口
  if command -v ss &>/dev/null; then
    local ports
    ports=$(ss -tlnp 2>/dev/null | grep -E ':(80|443)\b' | grep node | wc -l)
    if [ "$ports" -ge 1 ]; then
      log "端口监听正常"
    else
      warn "端口 80/443 未检测到 node 监听"
    fi
  fi

  # 本地 curl 测试
  if curl -sk --resolve "$BLOG_DOMAIN:443:$PUBLIC_IP" \
      "https://$BLOG_DOMAIN/" -o /dev/null -w "%{http_code}" 2>/dev/null | grep -qE '^2|^3'; then
    log "博客 HTTPS 访问正常"
  else
    warn "本地 HTTPS 测试未通过，可能需要等待 DNS 传播"
  fi
}

final_check

# ========== 安装后快照 ==========
create_post_snapshot() {
  log "创建安装后快照..."
  {
    echo "# MyBlog 安装后快照"
    echo "# 时间: $(date '+%Y-%m-%d %H:%M:%S')"
    echo "# 主机: $(hostname)"
    echo "# 系统: $OS_NAME"
    echo
    echo "# --- packages ---"
    if command -v rpm &>/dev/null; then rpm -qa --qf '%{NAME}\n' 2>/dev/null | sort
    elif command -v dpkg &>/dev/null; then dpkg -l 2>/dev/null | awk '$1=="ii"{print $2}' | sort
    fi
    echo
    echo "# --- systemd_units ---"
    systemctl list-unit-files --type=service 2>/dev/null | grep -iE "myblog|acme" || true
    echo
    echo "# --- cron ---"
    crontab -l 2>/dev/null || echo "# (empty)"
    echo
    echo "# --- firewall ---"
    command -v firewall-cmd &>/dev/null && firewall-cmd --list-all 2>/dev/null | grep -E "services|ports" || true
    command -v ufw &>/dev/null && ufw status 2>/dev/null | grep -v "Status:" || true
    echo
    echo "# --- nodejs ---"
    ls -la "$NODE_DIR/bin/" 2>/dev/null || echo "# (not installed)"
    echo
    echo "# --- myblog_dir ---"
    ls "$DEPLOY_DIR/" 2>/dev/null || echo "# (not installed)"
    echo
    echo "# --- acme ---"
    ls /root/.acme.sh/ 2>/dev/null | head -5 || echo "# (not installed)"
    echo
    echo "# --- certs ---"
    find "$DATA_DIR/certs" -name "*.pem" 2>/dev/null | sort || echo "# (none)"
    echo
    echo "# --- db ---"
    find "$DATA_DIR" -maxdepth 1 -name "*.db" -o -name "*.db-wal" 2>/dev/null | sort || echo "# (none)"
  } > "$POST_SNAP"
  log "安装后快照: $POST_SNAP ($(wc -l < "$POST_SNAP") 行)"
}

create_post_snapshot

# ========== 输出结果 ==========
echo
echo "=========================================="
echo -e "${GREEN}  部署完成！${NC}"
echo "=========================================="
echo
echo -e "  博客地址:   ${GREEN}https://$BLOG_DOMAIN${NC}"
echo -e "  管理后台:   ${GREEN}https://$ADMIN_DOMAIN${NC}"
echo
echo "  首次访问管理后台设置管理员账号密码"
echo
if [ "$DOMAIN_MODE_CUSTOM" = "0" ]; then
  warn "nip.io 域名使用自签名证书，浏览器会提示不安全"
fi
echo
echo "  管理命令:"
echo "    ${CYAN}l-ui${NC}         打开管理面板 (重启/修复/卸载等)"
echo "    查看日志:   journalctl -u myblog -f"
echo "    重启服务:   systemctl restart myblog"
echo "    停止服务:   systemctl stop myblog"
echo "    查看状态:   systemctl status myblog"
echo
echo "  数据目录: $DATA_DIR"
echo "  快照目录: $SNAP_DIR"
echo
echo "  系统信息:"
echo "    操作系统: $OS_NAME"
echo "    包管理器: $PKG_MGR"
echo "    公网 IP:  $PUBLIC_IP"
echo "=========================================="
