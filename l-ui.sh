#!/usr/bin/env bash
# l-ui — 我的博客管理工具
# 安装位置: /usr/local/bin/l-ui
# 依赖快照: /var/log/myblog/{pre,post}-install-snapshot.log

set -uo pipefail

# ========== 路径 ==========
SNAP_DIR="/var/log/myblog"
PRE_SNAP="$SNAP_DIR/pre-install-snapshot.log"
POST_SNAP="$SNAP_DIR/post-install-snapshot.log"
DEPLOY_DIR="/opt/myblog"
DATA_DIR="$DEPLOY_DIR/data"
NODE_DIR="/opt/nodejs"
SERVICE="myblog"
LUI_VERSION="1.0.0"

# ========== 颜色 ==========
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; }
info() { echo -e "${CYAN}[i]${NC} $1"; }
sep()  { echo -e "${CYAN}────────────────────────────────────────${NC}"; }

# ========== l-ui 清理 ==========
_lui_remove_all() {
  rm -f /usr/local/bin/l-ui
  # 删除所有大小写变体符号链接
  local v
  for v in l-uI l-Ui l-UI L-ui L-uI L-Ui L-UI; do
    rm -f "/usr/local/bin/$v" 2>/dev/null
  done
}

# ========== 系统检测 ==========
detect_pkg_mgr() {
  if command -v dnf &>/dev/null; then PKG_MGR="dnf"
  elif command -v yum &>/dev/null; then PKG_MGR="yum"
  elif command -v apt-get &>/dev/null; then PKG_MGR="apt"
  else PKG_MGR="unknown"
  fi
}

# ========== 快照读取 ==========
read_snapshot_field() {
  local file="$1" field="$2"
  if [ ! -f "$file" ]; then return 1; fi
  sed -n "/^# --- $field ---$/,/^# --- /{ /^# --- /d; p }" "$file"
}

# ========== 快照创建 ==========
create_snapshot() {
  local file="$1"
  local ts
  ts=$(date '+%Y-%m-%d %H:%M:%S')

  mkdir -p "$(dirname "$file")"

  {
    echo "# MyBlog 轻量快照"
    echo "# 时间: $ts"
    echo "# 主机: $(hostname)"
    echo
    echo "# --- packages ---"
    if command -v rpm &>/dev/null; then
      rpm -qa --qf '%{NAME}\n' 2>/dev/null | sort
    elif command -v dpkg &>/dev/null; then
      dpkg -l 2>/dev/null | awk '$1=="ii"{print $2}' | sort
    fi
    echo
    echo "# --- systemd_units ---"
    systemctl list-unit-files --type=service 2>/dev/null | grep -E "myblog|acme" || true
    echo
    echo "# --- cron ---"
    crontab -l 2>/dev/null || echo "# (empty)"
    echo
    echo "# --- firewall ---"
    if command -v firewall-cmd &>/dev/null; then
      firewall-cmd --list-all 2>/dev/null | grep -E "services|ports" || true
    fi
    if command -v ufw &>/dev/null; then
      ufw status 2>/dev/null | grep -v "Status:" || true
    fi
    echo
    echo "# --- nodejs ---"
    ls -la "$NODE_DIR/bin/" 2>/dev/null || echo "# (not installed)"
    echo
    echo "# --- myblog_dir ---"
    find "$DEPLOY_DIR" -maxdepth 1 -type f -name "*.js" -o -name "*.css" 2>/dev/null | sort || true
    echo
    echo "# --- acme ---"
    ls /root/.acme.sh/ 2>/dev/null | head -5 || echo "# (not installed)"
    echo
    echo "# --- certs ---"
    find "$DATA_DIR/certs" -name "*.pem" 2>/dev/null | sort || echo "# (none)"
    echo
    echo "# --- db ---"
    find "$DATA_DIR" -maxdepth 1 -name "*.db" -o -name "*.db-wal" 2>/dev/null | sort || echo "# (none)"
  } > "$file"

  log "快照已创建: $file ($(wc -l < "$file") 行)"
}

# ========== 快照对比 ==========
diff_snapshots() {
  if [ ! -f "$PRE_SNAP" ] || [ ! -f "$POST_SNAP" ]; then
    warn "快照文件缺失，无法精确卸载"
    return 1
  fi

  local pre_pkgs post_pkgs
  pre_pkgs=$(read_snapshot_field "$PRE_SNAP" "packages" | sort)
  post_pkgs=$(read_snapshot_field "$POST_SNAP" "packages" | sort)

  echo "=== 安装后新增的包 ==="
  comm -13 <(echo "$pre_pkgs") <(echo "$post_pkgs") | head -50

  local extra
  extra=$(comm -13 <(echo "$pre_pkgs") <(echo "$post_pkgs") | wc -l)
  echo "(共 $extra 个)"
}

# ========== 子命令 ==========

# --- 状态 ---
cmd_status() {
  echo
  info "我的博客 管理面板 v$LUI_VERSION"
  sep

  # 服务状态
  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then
    log "服务状态: 运行中"
  else
    warn "服务状态: 未运行"
  fi

  # 端口
  if command -v ss &>/dev/null; then
    local ports
    ports=$(ss -tlnp 2>/dev/null | grep -E "node" | grep -oE ":[0-9]+" | sort -u | tr '\n' ' ')
    info "监听端口:$ports"
  fi

  # Node.js
  if [ -x "$NODE_DIR/bin/node" ]; then
    info "Node.js: $($NODE_DIR/bin/node --version) ($NODE_DIR)"
  else
    warn "Node.js: 未安装"
  fi

  # 磁盘
  if [ -d "$DATA_DIR" ]; then
    local size
    size=$(du -sh "$DATA_DIR" 2>/dev/null | cut -f1)
    info "数据目录: $DATA_DIR ($size)"
  fi

  # 证书
  if [ -f "$DATA_DIR/certs/blog/fullchain.pem" ]; then
    info "博客证书: 已安装"
  else
    warn "博客证书: 未安装 (自签名)"
  fi

  # 快照
  if [ -f "$PRE_SNAP" ] && [ -f "$POST_SNAP" ]; then
    info "快照: 已创建 (pre + post)"
  else
    warn "快照: 缺失 (可能影响卸载)"
  fi

  # 读取域名
  if [ -f "$DEPLOY_DIR/data/settings.db" ] 2>/dev/null || [ -f "/etc/systemd/system/$SERVICE.service" ]; then
    local blog_host admin_host
    blog_host=$(grep -oP 'BLOG_HOST=\K.*' "/etc/systemd/system/$SERVICE.service" 2>/dev/null || echo "未知")
    admin_host=$(grep -oP 'ADMIN_HOST=\K.*' "/etc/systemd/system/$SERVICE.service" 2>/dev/null || echo "未知")
    info "博客域名: $blog_host"
    info "管理域名: $admin_host"
  fi
  echo
}

# --- 服务控制 ---
cmd_restart() {
  info "重启服务..."
  systemctl restart "$SERVICE" && log "服务已重启" || err "重启失败"
  sleep 1
  systemctl is-active --quiet "$SERVICE" && log "运行正常" || warn "启动可能有问题，查看: journalctl -u $SERVICE -n 20"
}

cmd_stop() {
  info "停止服务..."
  systemctl stop "$SERVICE" && log "服务已停止" || err "停止失败"
}

cmd_start() {
  info "启动服务..."
  systemctl start "$SERVICE" && log "服务已启动" || err "启动失败"
}

cmd_logs() {
  journalctl -u "$SERVICE" -n 50 --no-pager -f
}

# --- 错误修复 ---
cmd_repair() {
  echo
  info "开始错误修复..."
  sep

  # 1. 检查 Node.js
  if [ ! -x "$NODE_DIR/bin/node" ]; then
    warn "Node.js 缺失，重新安装..."
    local arch node_arch
    arch=$(uname -m)
    case "$arch" in
      x86_64)  node_arch="x64";;
      aarch64) node_arch="arm64";;
      *) err "不支持的架构: $arch"; return 1;;
    esac
    local NODE_VERSION="24.14.0"
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" \
      | tar -xJ --strip-components=1 -C "$NODE_DIR"
    log "Node.js 已重新安装"
  else
    log "Node.js 正常"
  fi

  # 2. 检查服务文件
  if [ ! -f "/etc/systemd/system/$SERVICE.service" ]; then
    warn "systemd 服务文件缺失"
    # 尝试从部署目录恢复
    if [ -f "$DEPLOY_DIR/server.js" ]; then
      info "重建 systemd 服务文件..."
      local blog_host admin_host
      blog_host=$(hostname)
      admin_host="admin.$blog_host"
      cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=My Blog Server
After=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=$DEPLOY_DIR
Environment=NODE_ENV=production
Environment=DATA_DIR=$DATA_DIR
Environment=PORT_HTTP=80
Environment=PORT_HTTPS=443
Environment=BLOG_HOST=$blog_host
Environment=ADMIN_HOST=$admin_host
ExecStart=$NODE_DIR/bin/node server.js
Restart=on-failure
RestartSec=10
AmbientCapabilities=CAP_NET_BIND_SERVICE
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
      systemctl daemon-reload
      log "服务文件已重建"
    fi
  else
    log "systemd 服务文件正常"
  fi

  # 3. 检查 acme.sh
  if [ ! -d "/root/.acme.sh" ]; then
    warn "acme.sh 缺失，重新安装..."
    cd /root
    curl -fsSL https://get.acme.sh | sh -s email=admin@localhost
    log "acme.sh 已重新安装"
  else
    log "acme.sh 正常"
  fi

  # 4. 检查权限
  if [ -d "$DEPLOY_DIR" ]; then
    chmod -R 755 "$DEPLOY_DIR" 2>/dev/null || true
    log "权限已修复"
  fi

  # 5. SELinux (RHEL)
  if command -v getenforce &>/dev/null; then
    local sel=$(getenforce 2>/dev/null || echo "Disabled")
    if [ "$sel" = "Enforcing" ]; then
      info "修复 SELinux 策略..."
      setsebool -P httpd_can_network_connect 1 2>/dev/null || true
      semanage fcontext -a -t httpd_var_lib_t "$DEPLOY_DIR/data(/.*)?" 2>/dev/null || true
      restorecon -Rv "$DEPLOY_DIR/data" 2>/dev/null || true
    fi
  fi

  # 6. 防火墙
  if command -v firewall-cmd &>/dev/null && systemctl is-active --quiet firewalld 2>/dev/null; then
    firewall-cmd --permanent --add-service=http  2>/dev/null || true
    firewall-cmd --permanent --add-service=https 2>/dev/null || true
    firewall-cmd --reload 2>/dev/null || true
    log "防火墙规则已修复"
  fi

  echo
  log "错误修复完成！"
  info "建议执行: l-ui → 重启服务"
  echo
}

# --- 重新安装 ---
cmd_reinstall() {
  echo
  warn "重新安装将重新下载并部署代码，但保留数据"
  read -p "确认重新安装? [y/N]: " confirm || true
  if [[ "$confirm" != [yY] ]]; then
    info "已取消"
    return
  fi

  info "停止服务..."
  systemctl stop "$SERVICE" 2>/dev/null || true

  info "备份当前配置..."
  local backup="/tmp/myblog-backup-$(date +%s)"
  mkdir -p "$backup"
  [ -d "$DATA_DIR" ] && cp -r "$DATA_DIR" "$backup/data"
  [ -f "/etc/systemd/system/$SERVICE.service" ] && cp "/etc/systemd/system/$SERVICE.service" "$backup/service"

  info "清除代码目录..."
  rm -rf "$DEPLOY_DIR"
  mkdir -p "$DEPLOY_DIR"

  info "从 GitHub 下载最新代码..."
  local tmp="/tmp/myblog-reinstall-$$"
  mkdir -p "$tmp"
  if curl -fsSL "https://github.com/elysianki4225-png/blog-new/archive/refs/heads/main.tar.gz" \
      -o "$tmp/repo.tar.gz"; then
    tar -xz --strip-components=1 -C "$tmp" -f "$tmp/repo.tar.gz"
    if [ -d "$tmp/app" ]; then
      cp -r "$tmp/app/"* "$DEPLOY_DIR/"
      log "代码已更新"
    else
      err "下载的代码格式异常"
    fi
  else
    err "下载失败"
  fi
  rm -rf "$tmp"

  # 恢复数据
  if [ -d "$backup/data" ]; then
    cp -r "$backup/data/"* "$DATA_DIR/"
    log "数据已恢复"
  fi

  # 恢复服务文件
  if [ -f "$backup/service" ]; then
    cp "$backup/service" "/etc/systemd/system/$SERVICE.service"
    systemctl daemon-reload
  fi

  rm -rf "$backup"

  info "启动服务..."
  systemctl start "$SERVICE"
  sleep 2
  systemctl is-active --quiet "$SERVICE" && log "重新安装完成" || warn "服务启动可能有问题"
  echo
}

# --- 卸载 ---
cmd_uninstall() {
  echo
  echo "  卸载模式:"
  echo "    1) 保留数据卸载 (仅删除程序，保留 /opt/myblog/data)"
  echo "    2) 完全卸载 (删除所有文件、数据、配置)"
  echo "    0) 取消"
  echo
  read -p "  选择模式: " mode || true

  case "$mode" in
    0) info "已取消"; return;;
    1) uninstall_keep_data;;
    2) uninstall_full;;
    *) err "无效选择"; return;;
  esac
}

uninstall_keep_data() {
  echo
  warn "将删除程序但保留数据目录 ($DATA_DIR)"
  read -p "确认? [y/N]: " c || true
  [[ "$c" != [yY] ]] && info "已取消" && return

  info "停止服务..."
  systemctl stop "$SERVICE" 2>/dev/null || true
  systemctl disable "$SERVICE" 2>/dev/null || true

  info "删除服务文件..."
  rm -f "/etc/systemd/system/$SERVICE.service"
  systemctl daemon-reload 2>/dev/null || true

  info "删除程序文件..."
  rm -rf "$DEPLOY_DIR"

  info "删除管理工具..."
  _lui_remove_all
  log "l-ui 已卸载"

  info "删除证书..."
  rm -rf "$DATA_DIR/certs" 2>/dev/null || true

  info "删除快照..."
  rm -rf "$SNAP_DIR" 2>/dev/null || true

  log "卸载完成！数据已保留在 $DATA_DIR"
  info "如需恢复: 重新运行安装脚本，将数据目录放回原位"
  echo
}

uninstall_full() {
  echo
  err "完全卸载将删除所有数据，此操作不可恢复！"
  read -p "输入 YES 确认: " confirm || true
  if [ "$confirm" != "YES" ]; then
    info "已取消"
    return
  fi

  info "停止服务..."
  systemctl stop "$SERVICE" 2>/dev/null || true
  systemctl disable "$SERVICE" 2>/dev/null || true

  info "删除服务文件..."
  rm -f "/etc/systemd/system/$SERVICE.service"
  systemctl daemon-reload 2>/dev/null || true

  info "删除程序和数据..."
  rm -rf "$DEPLOY_DIR"

  info "删除管理工具..."
  _lui_remove_all
  log "l-ui 已完全卸载"

  info "删除 Node.js ($NODE_DIR)..."
  rm -rf "$NODE_DIR"

  # 根据快照卸载依赖包
  if [ -f "$PRE_SNAP" ] && [ -f "$POST_SNAP" ]; then
    info "根据快照卸载安装时新增的包..."
    local pre_pkgs post_pkgs new_pkgs
    pre_pkgs=$(read_snapshot_field "$PRE_SNAP" "packages" | sort)
    post_pkgs=$(read_snapshot_field "$POST_SNAP" "packages" | sort)
    new_pkgs=$(comm -13 <(echo "$pre_pkgs") <(echo "$post_pkgs"))

    if [ -n "$new_pkgs" ]; then
      local count
      count=$(echo "$new_pkgs" | wc -l)
      info "发现 $count 个安装时新增的包"

      # 过滤掉系统关键包，只卸载明确由我们安装的
      local safe_to_remove=""
      while IFS= read -r pkg; do
        case "$pkg" in
          socat|nmap-ncat|nmap-ncat-libs|nmap-ncat-ncat|ca-certificates)
            safe_to_remove="$safe_to_remove $pkg"
            ;;
          # git/curl/openssl 可能是系统已有的，保留
          # xz/tar/gzip 是基础工具，保留
        esac
      done <<< "$new_pkgs"

      if [ -n "$safe_to_remove" ]; then
        info "将卸载:$safe_to_remove"
        if [ "$PKG_MGR" = "apt" ]; then
          apt-get remove -y -q $safe_to_remove 2>/dev/null || true
        elif [ "$PKG_MGR" = "dnf" ]; then
          dnf remove -y -q $safe_to_remove 2>/dev/null || true
        elif [ "$PKG_MGR" = "yum" ]; then
          yum remove -y -q $safe_to_remove 2>/dev/null || true
        fi
        log "包已卸载"
      else
        info "无可安全卸载的包 (系统关键依赖已跳过)"
      fi
    fi
  else
    warn "快照缺失，跳过包卸载"
  fi

  info "删除证书和快照..."
  rm -rf "$DATA_DIR" 2>/dev/null || true
  rm -rf "$SNAP_DIR" 2>/dev/null || true

  info "清理 crontab..."
  (crontab -l 2>/dev/null | grep -v "acme.sh";) | crontab - 2>/dev/null || true

  info "清理防火墙规则..."
  if command -v firewall-cmd &>/dev/null; then
    firewall-cmd --permanent --remove-service=http  2>/dev/null || true
    firewall-cmd --permanent --remove-service=https 2>/dev/null || true
    firewall-cmd --reload 2>/dev/null || true
  fi
  if command -v ufw &>/dev/null; then
    ufw delete allow 80/tcp  2>/dev/null || true
    ufw delete allow 443/tcp 2>/dev/null || true
  fi

  echo
  log "完全卸载完成"
  echo
}

# --- 修改域名 ---
cmd_change_domain() {
  echo
  info "修改域名"
  sep

  local svc_file="/etc/systemd/system/$SERVICE.service"
  if [ ! -f "$svc_file" ]; then
    err "服务文件不存在"
    return
  fi

  read -p "  新的博客域名: " new_blog || true
  if [ -z "$new_blog" ]; then
    err "域名不能为空"
    return
  fi

  local new_admin="admin.$new_blog"

  sed -i "s/BLOG_HOST=.*/BLOG_HOST=$new_blog/" "$svc_file"
  sed -i "s/ADMIN_HOST=.*/ADMIN_HOST=$new_admin/" "$svc_file"

  systemctl daemon-reload

  info "域名已更新:"
  info "  博客: $new_blog"
  info "  管理: $new_admin"

  read -p "  立即重启服务? [y/N]: " restart || true
  if [[ "$restart" == [yY] ]]; then
    systemctl restart "$SERVICE"
    log "服务已重启"
  fi
  echo
}

# --- 查看快照 ---
cmd_snapshots() {
  echo
  info "快照信息"
  sep
  for f in "$PRE_SNAP" "$POST_SNAP"; do
    if [ -f "$f" ]; then
      info "$f"
      info "  大小: $(wc -l < "$f") 行, $(du -h "$f" | cut -f1)"
    else
      warn "$f (缺失)"
    fi
  done
  echo
  read -p "查看差异? [y/N]: " show_diff || true
  if [[ "$show_diff" == [yY] ]]; then
    diff_snapshots
  fi
  echo
}

# ========== 主菜单 ==========
show_menu() {
  echo
  echo -e "${BOLD}  ╔══════════════════════════════════════╗${NC}"
  echo -e "${BOLD}  ║   我的博客 管理工具 (l-ui) v$LUI_VERSION  ║${NC}"
  echo -e "${BOLD}  ╚══════════════════════════════════════╝${NC}"
  echo
  echo "    ${CYAN}服务管理${NC}"
  echo "    1) 查看状态"
  echo "    2) 重启服务"
  echo "    3) 停止服务"
  echo "    4) 启动服务"
  echo "    5) 实时日志"
  echo
  echo "    ${CYAN}维护${NC}"
  echo "    6) 错误修复"
  echo "    7) 重新安装 (保留数据)"
  echo "    8) 修改域名"
  echo "    9) 查看快照"
  echo
  echo "    ${RED}卸载${NC}"
  echo "    10) 卸载 (保留数据)"
  echo "    11) 完全卸载"
  echo
  echo "    0) 退出"
  echo
}

main() {
  detect_pkg_mgr

  # 如果没有参数，进入交互菜单
  if [ $# -eq 0 ]; then
    while true; do
      show_menu
      # EOF (stdin 关闭/非交互) 时退出, 避免无限重绘菜单
      if ! read -p "  请选择 [0-11]: " choice; then info "stdin 已关闭，退出。"; exit 0; fi
      echo
      case "$choice" in
        1) cmd_status;;
        2) cmd_restart;;
        3) cmd_stop;;
        4) cmd_start;;
        5) cmd_logs;;
        6) cmd_repair;;
        7) cmd_reinstall;;
        8) cmd_change_domain;;
        9) cmd_snapshots;;
        10) cmd_uninstall;;
        11) cmd_uninstall;;  # same entry point, user picks mode
        0) info "再见！"; exit 0;;
        *) err "无效选项，请重试";;
      esac
      echo
      read -p "按回车继续..." || true
    done
  else
    # 支持命令行模式: l-ui status, l-ui restart, etc.
    case "$1" in
      status)   cmd_status;;
      restart)  cmd_restart;;
      stop)     cmd_stop;;
      start)    cmd_start;;
      logs)     cmd_logs;;
      repair)   cmd_repair;;
      reinstall) cmd_reinstall;;
      domain)   cmd_change_domain;;
      snapshots) cmd_snapshots;;
      uninstall) cmd_uninstall;;
      --version) echo "l-ui v$LUI_VERSION"; exit 0;;
      --help|-h)
        echo "用法: l-ui [命令]"
        echo "  无参数: 交互菜单"
        echo "  命令: status restart stop start logs repair reinstall domain snapshots uninstall"
        exit 0;;
      *) err "未知命令: $1，运行 l-ui --help"; exit 1;;
    esac
  fi
}

main "$@"
