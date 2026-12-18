#!/bin/bash

# Applizor ERP - Ubuntu Deployment Script
# This script automates the deployment of Applizor ERP on a fresh Ubuntu server.

set -e

echo "🚀 Starting Applizor ERP Deployment on Ubuntu..."

# 1. Update and Install Dependencies
echo "Update system and install dependencies..."
sudo apt-get update
sudo apt-get install -y \
    ca-certificates \
    curl \
    gnupg \
    lsb-release \
    git

# 2. Install Docker (if not installed)
if ! command -v docker &> /dev/null; then
    echo "Installing Docker..."
    sudo mkdir -p /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
      $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
    sudo apt-get update
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
    sudo usermod -aG docker $USER
    echo "✅ Docker installed"
else
    echo "ℹ️  Docker is already installed"
fi

# 3. Ensure Docker Compose is available
if ! docker compose version &> /dev/null; then
    echo "Installing Docker Compose..."
    sudo apt-get install -y docker-compose-plugin
    echo "✅ Docker Compose installed"
else
    echo "ℹ️  Docker Compose is already available"
fi

# 4. Setup Environment Files
echo "Setting up environment files..."
if [ ! -f backend/.env ]; then
    if [ -f backend/.env.example ]; then
        cp backend/.env.example backend/.env
        echo "✅ Backend .env copied from .env.example"
    else
        # Koi default DB password hardcode nahi - POSTGRES_PASSWORD env se aana chahiye.
        : "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD set karo (koi default password nahi hai)}"
        # JWT secret runtime par generate hota hai (literal placeholder nahi likha jata).
        JWT_SECRET="$(openssl rand -base64 32)"
        cat > backend/.env << EOF
DATABASE_URL="postgresql://applizor:${POSTGRES_PASSWORD}@${DB_HOST:-postgres}:${DB_PORT:-5432}/applizor_erp?schema=public"
PORT=5000
NODE_ENV=production
JWT_SECRET=${JWT_SECRET}
JWT_EXPIRES_IN=7d
EOF
        echo "✅ Backend .env initialized (POSTGRES_PASSWORD from env, random JWT_SECRET)"
    fi
fi

if [ ! -f frontend/.env ]; then
    if [ -f frontend/.env.example ]; then
        cp frontend/.env.example frontend/.env
        echo "✅ Frontend .env copied from .env.example"
    else
        cat > frontend/.env << 'EOF'
NEXT_PUBLIC_API_URL=http://localhost:5000/api
EOF
        echo "✅ Frontend .env initialized with defaults"
    fi
fi

# 5. Build and Start Production Containers
echo "Building and starting production containers..."
docker compose -f docker-compose.prod.yml up -d --build

# 6. Verify backend is ready and run database migrations
echo "Checking backend container..."
# Prod compose me postgres service nahi hai (DB external hai), isliye backend container ready hone ka wait karte hain.
MAX_RETRIES=30
COUNT=0
until docker compose -f docker-compose.prod.yml exec -T backend node -e "process.exit(0)" > /dev/null 2>&1; do
    if [ "$COUNT" -ge "$MAX_RETRIES" ]; then
        echo "❌ Backend failed to become ready in time."
        docker compose -f docker-compose.prod.yml logs backend
        exit 1
    fi
    echo "Waiting for backend to be ready... ($COUNT/$MAX_RETRIES)"
    sleep 2
    COUNT=$((COUNT+1))
done

echo "Running Prisma operations..."
docker compose -f docker-compose.prod.yml exec -T backend npx prisma generate
docker compose -f docker-compose.prod.yml exec -T backend npx prisma migrate deploy

# Admin seed password: env se lo, warna random generate karo. seed.ts abhi hardcoded
# password use karta hai, isliye seed ke baad admin ka password neeche update karte hain.
SEED_ADMIN_PASSWORD="${SEED_ADMIN_PASSWORD:-$(openssl rand -base64 18)}"
docker compose -f docker-compose.prod.yml exec -T -e SEED_ADMIN_PASSWORD="$SEED_ADMIN_PASSWORD" backend npm run seed

# seed.ts admin password hardcode karta hai; agar abhi bhi default hai to env wale password se overwrite karo.
ADMIN_PASSWORD_STATUS="$(docker compose -f docker-compose.prod.yml exec -T -e ADMIN_PASSWORD="$SEED_ADMIN_PASSWORD" backend node -e '
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");
(async () => {
  const prisma = new PrismaClient();
  try {
    const email = "admin@applizor.com";
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      console.log("MISSING");
      return;
    }
    if (!(await bcrypt.compare("password123", user.password))) {
      console.log("KEPT");
      return;
    }
    await prisma.user.update({
      where: { email },
      data: { password: await bcrypt.hash(process.env.ADMIN_PASSWORD, 10) },
    });
    console.log("SET");
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => { console.error(err); process.exit(1); });
')"

if [ "$ADMIN_PASSWORD_STATUS" = "SET" ]; then
    echo "🔑 Admin login: admin@applizor.com / ${SEED_ADMIN_PASSWORD}"
    echo "   (password sirf is baar print hua hai - safe jagah note karo aur first login par change karo)"
else
    echo "ℹ️ Admin password unchanged (status: ${ADMIN_PASSWORD_STATUS}) - SEED_ADMIN_PASSWORD apply nahi hua."
fi

echo ""
echo "🎉 Applizor ERP has been deployed successfully!"
echo "-----------------------------------------------"
echo "Frontend: http://localhost:3000"
echo "Backend:  http://localhost:5000"
echo "-----------------------------------------------"
echo ""
echo "⚠️  IMPORTANT: Please update backend/.env and frontend/.env with secure secrets and proper URLs"
echo "and restart the containers: docker compose -f docker-compose.prod.yml restart"
