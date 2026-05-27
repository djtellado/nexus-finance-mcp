FROM node:20-alpine
ENV NEXUS_FINANCE_API_KEY=nf_test
RUN npx --yes @nexus-finance/mcp --version 2>/dev/null || true
ENTRYPOINT ["npx", "--yes", "@nexus-finance/mcp"]
