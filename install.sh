#!/usr/bin/env bash
# 我的博客 - 一键部署脚本
# 支持: Debian 11/13, Ubuntu 22/26, Rocky Linux 8/9
# 全自动: HTTPS 证书, IP 检测, 随机域名或自定义域名

set -euo pipefail

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

log() { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err() { echo -e "${RED}[✗]${NC} $1"; }

# 检查 root
if [ "$EUID" -ne 0 ]; then
  err "请使用 root 或 sudo 运行此脚本"
  exit 1
fi

# 检查操作系统
if [ ! -f /etc/os-release ]; then
  err "无法识别操作系统"
  exit 1
fi

source /etc/os-release
OS_ID="$ID"
OS_VERSION="$VERSION_ID"

case "$OS_ID" in
  debian)
    case "$OS_VERSION" in
      11|13) log "检测到 Debian $OS_VERSION";;
      *) err "仅支持 Debian 11 或 13，当前版本: $OS_VERSION"; exit 1;;
    esac
    PKG_MGR="apt"
    ;;
  ubuntu)
    case "$OS_VERSION" in
      22.04|26.04) log "检测到 Ubuntu $OS_VERSION";;
      *) err "仅支持 Ubuntu 22.04 或 26.04，当前版本: $OS_VERSION"; exit 1;;
    esac
    PKG_MGR="apt"
    ;;
  rocky|rhel|centos|almalinux)
    case "$OS_VERSION" in
      8*|9*) log "检测到 ${PRETTY_NAME}";;
      *) err "仅支持 Rocky/RHEL/CentOS/AlmaLinux 8 或 9，当前版本: $OS_VERSION"; exit 1;;
    esac
    PKG_MGR="dnf"
    ;;
  *)
    err "不支持的操作系统: $OS_ID，仅支持 Debian 11/13、Ubuntu 22/26 或 Rocky Linux 8/9"
    exit 1
    ;;
esac

# 安装依赖
log "安装系统依赖..."
if [ "$PKG_MGR" = "apt" ]; then
  apt-get update -qq
  apt-get install -y -qq curl git openssl socat netcat > /dev/null
else
  # Rocky/RHEL 系使用 dnf
  dnf install -y -q curl git openssl socat nmap-ncat > /dev/null 2>&1 || \
  yum install -y -q curl git openssl socat nmap-ncat > /dev/null 2>&1 || true
fi

# 检查 Node.js
NODE_VERSION="24.14.0"
NODE_DIR="/opt/nodejs"
if [ ! -x "$NODE_DIR/bin/node" ]; then
  log "安装 Node.js $NODE_VERSION..."
  mkdir -p "$NODE_DIR"
  cd /tmp
  ARCH=$(uname -m)
  case "$ARCH" in
    x86_64) NODE_ARCH="x64";;
    aarch64) NODE_ARCH="arm64";;
    *) err "不支持的架构: $ARCH"; exit 1;;
  esac
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz" | tar -xJ --strip-components=1 -C "$NODE_DIR"
  log "Node.js 已安装到 $NODE_DIR"
else
  log "Node.js 已存在: $($NODE_DIR/bin/node --version)"
fi

export PATH="$NODE_DIR/bin:$PATH"

# 检测公网 IP
log "检测公网 IP..."
PUBLIC_IP=""
for svc in "https://api.ipify.org" "https://ifconfig.me" "https://icanhazip.com"; do
  PUBLIC_IP=$(curl -fs --max-time 5 "$svc" 2>/dev/null || true)
  if [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    break
  fi
done

if [ -z "$PUBLIC_IP" ]; then
  err "无法检测公网 IP"
  exit 1
fi
log "公网 IP: $PUBLIC_IP"

# 询问域名模式
echo
echo "请选择域名模式:"
echo "  1) 自动分配 (随机前缀 + IP + nip.io)"
echo "  2) 自定义域名 (需要 DNS 已指向此 IP)"
read -p "输入选项 [1/2] (默认 1): " DOMAIN_MODE
DOMAIN_MODE=${DOMAIN_MODE:-1}

if [ "$DOMAIN_MODE" = "2" ]; then
  read -p "请输入博客域名 (例如 blog.example.com): " BLOG_DOMAIN
  if [ -z "$BLOG_DOMAIN" ]; then
    err "域名不能为空"
    exit 1
  fi
  ADMIN_DOMAIN="admin.$BLOG_DOMAIN"
  log "博客域名: $BLOG_DOMAIN"
  log "管理域名: $ADMIN_DOMAIN"
  DOMAIN_MODE_CUSTOM=1
else
  RANDOM_PREFIX=$(tr -dc 'a-z0-9' < /dev/urandom | head -c 6)
  NIP_DOMAIN="blog.$RANDOM_PREFIX.$(echo $PUBLIC_IP | tr '.' '-').nip.io"
  BLOG_DOMAIN="$NIP_DOMAIN"
  ADMIN_DOMAIN="admin.$NIP_DOMAIN"
  log "自动分配域名:"
  log "  博客: $BLOG_DOMAIN"
  log "  管理: $ADMIN_DOMAIN"
  DOMAIN_MODE_CUSTOM=0
fi

# 部署目录
DEPLOY_DIR="/opt/myblog"
DATA_DIR="$DEPLOY_DIR/data"
mkdir -p "$DEPLOY_DIR" "$DATA_DIR"

# 复制代码
log "部署应用到 $DEPLOY_DIR..."
cp -r /home/user/blog-new/app/* "$DEPLOY_DIR/"
cd "$DEPLOY_DIR"

# 创建 systemd 服务
log "配置 systemd 服务..."
cat > /etc/systemd/system/myblog.service <<EOF
[Unit]
Description=My Blog Server
After=network.target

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

# 加载服务
systemctl daemon-reload
systemctl enable myblog

# 启动服务（先用自签名证书）
log "启动服务 (自签名证书)..."
systemctl start myblog
sleep 2

if ! systemctl is-active --quiet myblog; then
  err "服务启动失败"
  journalctl -u myblog -n 20 --no-pager
  exit 1
fi
log "服务已启动"

# 安装 acme.sh 并申请证书
log "安装 acme.sh..."
cd /root
if [ ! -d "/root/.acme.sh" ]; then
  curl -fsSL https://get.acme.sh | sh -s email=admin@$BLOG_DOMAIN
fi

ACME_SH="/root/.acme.sh/acme.sh"
WEBROOT="$DATA_DIR/acme-webroot"
mkdir -p "$WEBROOT"

# 申请证书
if [ "$DOMAIN_MODE_CUSTOM" = "1" ]; then
  log "申请 Let's Encrypt 证书 (需要 DNS 已生效)..."
  
  # 博客证书
  if ! $ACME_SH --issue -d "$BLOG_DOMAIN" --webroot "$WEBROOT" --force; then
    warn "博客证书申请失败，请检查 DNS 解析"
    warn "继续运行（使用自签名证书）..."
    CERT_BLOG_OK=0
  else
    CERT_BLOG_OK=1
  fi
  
  # 管理证书
  if ! $ACME_SH --issue -d "$ADMIN_DOMAIN" --webroot "$WEBROOT" --force; then
    warn "管理证书申请失败"
    CERT_ADMIN_OK=0
  else
    CERT_ADMIN_OK=1
  fi
  
  if [ "$CERT_BLOG_OK" = "1" ] && [ "$CERT_ADMIN_OK" = "1" ]; then
    log "安装证书到 $DATA_DIR/certs/..."
    
    # 博客证书
    mkdir -p "$DATA_DIR/certs/blog"
    $ACME_SH --install-cert -d "$BLOG_DOMAIN" \
      --key-file "$DATA_DIR/certs/blog/privkey.pem" \
      --fullchain-file "$DATA_DIR/certs/blog/fullchain.pem" \
      --ca-file "$DATA_DIR/certs/blog/chain.pem"
    
    # 管理证书
    mkdir -p "$DATA_DIR/certs/admin"
    $ACME_SH --install-cert -d "$ADMIN_DOMAIN" \
      --key-file "$DATA_DIR/certs/admin/privkey.pem" \
      --fullchain-file "$DATA_DIR/certs/admin/fullchain.pem" \
      --ca-file "$DATA_DIR/certs/admin/chain.pem"
    
    log "证书已安装，重载服务..."
    systemctl kill -s USR1 myblog
    sleep 1
    log "✓ Let's Encrypt 证书已生效"
  else
    warn "使用自签名证书，浏览器会提示不安全"
  fi
else
  log "nip.io 域名不支持 Let's Encrypt，使用自签名证书"
  warn "浏览器会提示不安全，这是正常的"
fi

# 配置自动续期
if [ "$DOMAIN_MODE_CUSTOM" = "1" ] && [ "${CERT_BLOG_OK:-0}" = "1" ]; then
  log "配置自动续期..."
  (crontab -l 2>/dev/null | grep -v "acme.sh --cron"; echo "0 0 * * * $ACME_SH --cron --home /root/.acme.sh > /dev/null") | crontab -
fi

# 输出结果
echo
echo "=========================================="
echo -e "${GREEN}部署完成！${NC}"
echo "=========================================="
echo
echo "博客地址:"
echo -e "  ${GREEN}https://$BLOG_DOMAIN${NC}"
echo
echo "管理后台:"
echo -e "  ${GREEN}https://$ADMIN_DOMAIN${NC}"
echo
echo "首次访问管理后台会要求设置管理员账号密码"
echo
if [ "$DOMAIN_MODE_CUSTOM" = "0" ]; then
  warn "nip.io 域名使用自签名证书，浏览器会提示不安全，这是正常的"
fi
echo
echo "管理命令:"
echo "  查看日志: journalctl -u myblog -f"
echo "  重启服务: systemctl restart myblog"
echo "  停止服务: systemctl stop myblog"
echo
echo "数据目录: $DATA_DIR"
echo "=========================================="
