#!/bin/bash
# ============================================================
# 方言档案馆 · 一键部署脚本（阿里云香港服务器 / Ubuntu）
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

# 1. 系统依赖（git 用来拉代码，build-essential 用来编译 better-sqlite3）
echo "→ 安装系统依赖..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg apt-transport-https build-essential python3 > /dev/null

# 2. Node.js 20
if ! command -v node > /dev/null 2>&1; then
  echo "→ 安装 Node.js..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - > /dev/null 2>&1
  apt-get install -y -qq nodejs > /dev/null
fi
echo "  node: $(node -v)"

# 3. 拉取应用代码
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

# 4. 安装 Node 依赖
echo "→ 安装 Node 依赖（首次约 1-2 分钟）..."
npm install --omit=dev --silent

# 5. 写入管理口令
mkdir -p $APP_DIR/data
cat > $APP_DIR/data/config.json <<CFG
{
  "adminPassword": "$PASSWORD"
}
CFG

# 6. 配置 Caddy（有域名=自动 HTTPS，无域名=IP 直接访问）
echo "→ 配置 Web 服务..."
if [ -n "$DOMAIN" ]; then
  SITE_BLOCK="$DOMAIN"
  SCHEME="https"
  FINAL_URL="https://$DOMAIN"
else
  SITE_BLOCK=":80"
  SCHEME="http"
  IPADDR=$(curl -s --max-time 6 ifconfig.me || hostname -I | awk '{print $1}')
  FINAL_URL="http://$IPADDR"
fi

cat > /etc/caddy/Caddyfile <<CADDY
$SITE_BLOCK {
    root * $APP_DIR/public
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

# 7. 系统服务，开机自启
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
systemctl enable caddy > /dev/null 2>&1
systemctl restart caddy

sleep 3
echo ""
echo "=============================================="
echo "  ✅ 部署完成！"
echo "  网址: $FINAL_URL"
echo "  管理口令: $PASSWORD"
echo "=============================================="
echo ""
echo "专家直接打开网址即可查看、在线试听。"
echo "老师点右上角「管理入口」输入口令上传。"
if [ -z "$DOMAIN" ]; then
  echo ""
  echo "提示：现在是 IP 访问。以后买了域名，把域名解析到本服务器 IP，"
  echo "      再跑一次：sudo bash install.sh 你的域名 $PASSWORD"
  echo "      即可自动升级为 HTTPS。"
fi
