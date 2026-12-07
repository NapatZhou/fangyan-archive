#!/bin/bash
# ============================================================
# 方言档案馆 · 一键部署脚本（通用 Linux：Ubuntu/Debian/CentOS/阿里云Linux）
#
# 用法二选一：
#   有域名：sudo bash install.sh 你的域名.com 你的管理口令
#   无域名：sudo bash install.sh 你的管理口令
#           （先用 http://服务器IP 访问，之后买了域名再跑一次升级成 HTTPS）
# ============================================================
set -e

DOMAIN=""
PASSWORD="fangyan"
if [ $# -ge 2 ]; then
  DOMAIN="$1"; PASSWORD="$2"
elif [ $# -eq 1 ]; then
  PASSWORD="$1"
fi

echo "=============================================="
echo "  方言档案馆 部署"
if [ -n "$DOMAIN" ]; then echo "  域名: $DOMAIN"; else echo "  模式: IP 直接访问（暂无域名）"; fi
echo "  管理口令: $PASSWORD"
echo "=============================================="

# ---------- 自动识别系统 ----------
if command -v apt-get > /dev/null 2>&1; then
  PKG=apt
elif command -v dnf > /dev/null 2>&1; then
  PKG=dnf
elif command -v yum > /dev/null 2>&1; then
  PKG=yum
else
  echo "❌ 无法识别系统（需要 apt/dnf/yum）。请使用 Ubuntu、Debian、CentOS 或阿里云 Linux。"
  exit 1
fi
echo "→ 检测到系统包管理器: $PKG"
. /etc/os-release 2>/dev/null || true
echo "  系统: ${PRETTY_NAME:-未知}"

# ---------- 1. 系统依赖 ----------
echo "→ 安装系统依赖..."
export DEBIAN_FRONTEND=noninteractive
if [ "$PKG" = "apt" ]; then
  apt-get update -qq
  apt-get install -y -qq curl git ca-certificates gnupg apt-transport-https build-essential python3 > /dev/null
else
  $PKG install -y -q curl git ca-certificates gnupg gcc gcc-c++ make python3 > /dev/null 2>&1 || \
  $PKG install -y -q curl git ca-certificates gnupg gcc-c++ make python3 > /dev/null
fi

# ---------- 2. Node.js 20 ----------
if ! command -v node > /dev/null 2>&1; then
  echo "→ 安装 Node.js..."
  if [ "$PKG" = "apt" ]; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - > /dev/null 2>&1
    apt-get install -y -qq nodejs > /dev/null
  else
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - > /dev/null 2>&1
    $PKG install -y -q nodejs > /dev/null
  fi
fi
echo "  node: $(node -v)"

# ---------- 3. 拉取应用代码 ----------
APP_DIR=/opt/fangyan-archive
echo "→ 部署应用到 $APP_DIR ..."
if [ -d "$APP_DIR/.git" ]; then
  cd $APP_DIR && git pull || true
else
  rm -rf $APP_DIR
  git clone https://github.com/napatzhou/fangyan-archive.git $APP_DIR
  cd $APP_DIR
fi

if [ ! -f "$APP_DIR/server.js" ]; then
  echo "❌ 没找到 server.js。请先把本目录的文件上传到 GitHub 仓库，再重新运行此脚本。"
  exit 1
fi

# 兼容：网页文件在根目录或 public/ 都可以
if [ ! -f "$APP_DIR/public/index.html" ] && [ -f "$APP_DIR/index.html" ]; then
  echo "→ 网页文件在根目录，兼容处理..."
fi

# ---------- 4. 安装 Node 依赖 ----------
echo "→ 安装 Node 依赖（首次约 1-3 分钟）..."
npm install --omit=dev --silent || npm install --omit=dev

# ---------- 5. 写入管理口令 ----------
mkdir -p $APP_DIR/data
cat > $APP_DIR/data/config.json <<CFG
{
  "adminPassword": "$PASSWORD"
}
CFG

# ---------- 6. 配置 Caddy（自动 HTTPS） ----------
echo "→ 安装 Caddy 并配置 Web 服务..."
if ! command -v caddy > /dev/null 2>&1; then
  if [ "$PKG" = "apt" ]; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list > /dev/null
    apt-get update -qq && apt-get install -y -qq caddy > /dev/null
  else
    $PKG install -y -q yum-plugin-copr > /dev/null 2>&1 || true
    $PKG copr enable -y @caddy/caddy > /dev/null 2>&1 || true
    $PKG install -y -q caddy > /dev/null 2>&1 || {
      echo "⚠️ Caddy 自动安装失败，改用内置 HTTP 服务模式（仅 IP 访问）。"
    }
  fi
fi

if [ -n "$DOMAIN" ]; then
  SITE_BLOCK="$DOMAIN"
  FINAL_URL="https://$DOMAIN"
else
  SITE_BLOCK=":80"
  IPADDR=$(curl -s --max-time 6 ifconfig.me || hostname -I | awk '{print $1}')
  FINAL_URL="http://$IPADDR"
fi

if command -v caddy > /dev/null 2>&1; then
  cat > /etc/caddy/Caddyfile <<CADDY
$SITE_BLOCK {
    root * $APP_DIR
    encode gzip
    request_body {
        max_size 210MB
    }
    handle /api/* {
        reverse_proxy 127.0.0.1:3000
    }
    handle {
        try_files {path} /index.html
        file_server
    }
}
CADDY
fi

# ---------- 7. 系统服务，开机自启 ----------
echo "→ 注册系统服务..."
cat > /etc/systemd/system/fangyan.service <<SVC
[Unit]
Description=Fangyan Archive
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
ExecStart=$(which node) $APP_DIR/server.js
Restart=always
RestartSec=5
Environment=PORT=3000
Environment=ADMIN_PASSWORD=$PASSWORD
Environment=DATA_DIR=$APP_DIR/data

[Install]
WantedBy=multi-user.target
SVC

systemctl daemon-reload
systemctl enable fangyan > /dev/null 2>&1
systemctl restart fangyan

if command -v caddy > /dev/null 2>&1; then
  systemctl enable caddy > /dev/null 2>&1
  systemctl restart caddy
else
  # 无 Caddy 时，用 nginx 或直接暴露 3000 端口
  if command -v firewall-cmd > /dev/null 2>&1; then
    firewall-cmd --permanent --add-port=3000/tcp > /dev/null 2>&1 || true
    firewall-cmd --reload > /dev/null 2>&1 || true
  fi
  FINAL_URL="http://$(curl -s --max-time 6 ifconfig.me || hostname -I | awk '{print $1}'):3000"
fi

# 阿里云安全组提示
echo ""
echo "=============================================="
echo "  ✅ 部署完成！"
echo "  网址: $FINAL_URL"
echo "  管理口令: $PASSWORD"
echo "=============================================="
echo ""
echo "专家直接打开网址即可查看、在线试听。"
echo "老师点右上角「管理入口」输入口令上传。"
echo ""
echo "⚠️ 如果网页打不开，请到阿里云控制台 → 安全组，放行端口 80（和 3000）。"
