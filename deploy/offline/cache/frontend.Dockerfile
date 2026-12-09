ARG MEMO_FRONTEND_DEPS
FROM ${MEMO_FRONTEND_DEPS} AS build
WORKDIR /app
# Prepared node_modules match the committed package.json and lockfile.
COPY . .
ENV VITE_MEMO_BACKEND=spring
RUN npm run build
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
