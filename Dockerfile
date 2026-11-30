FROM node:22-slim AS front
WORKDIR /src/FrondEnd
COPY FrondEnd/package*.json ./
RUN npm ci
COPY FrondEnd/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS back
WORKDIR /src
COPY BackEnd/ BackEnd/
RUN dotnet publish BackEnd -c Release -o /out
COPY --from=front /src/FrondEnd/dist/ /out/wwwroot/

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=back /out .
ENV ASPNETCORE_ENVIRONMENT=Production
CMD ["sh", "-c", "ASPNETCORE_URLS=http://0.0.0.0:${PORT:-8080} dotnet BackEnd.dll"]
