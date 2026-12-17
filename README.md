# ContaCerta

Aplicação web responsiva para clientes, cobranças, pagamentos e lembretes. Os dados compartilhados ficam no Supabase; o navegador recebe somente a chave pública `anon`/publishable. A autorização efetiva dos dados é feita pelas políticas RLS no banco.

## Requisitos

- Node.js 22.12 ou superior e npm.
- Um projeto Supabase configurado.
- Uma plataforma de hospedagem de arquivos estáticos, como Vercel ou Netlify.

## Configuração do Supabase

1. Crie um projeto Supabase e mantenha a URL e a chave pública do projeto disponíveis. **Nunca** use `service_role` ou outra chave secreta no navegador, em variáveis `VITE_*` ou no Git.
2. No Supabase, configure o provedor de e-mail e os endereços de redirecionamento de autenticação para incluir a URL local e os domínios finais do site.
3. Desative o cadastro público de usuários. O aplicativo só envia links para contas existentes e a função SQL também exige um convite e um e-mail confirmado.
4. Conecte o repositório à integração GitHub do Supabase. Para um banco novo e vazio, a migration inicial em `supabase/migrations/` cria o esquema. A integração aplica migrations pendentes quando há push; não conecte nem faça push para um banco com dados sem revisar o plano.
5. Depois da migration inicial, edite `supabase/bootstrap-owner.sql.example` com o e-mail verificado do proprietário e execute esse arquivo manualmente no SQL Editor. Crie/convidе a mesma conta em **Authentication → Users**, confirme o e-mail e entre no aplicativo.
6. Convide membros pela área **Equipe** e crie suas contas em **Authentication → Users**.

`schema-v2.sql` é uma cópia para instalação manual/local do esquema, sem criar um usuário proprietário. Para bancos que já usam o `schema.sql` antigo, a migração está isolada em `supabase/manual-migrations/upgrade-from-legacy.sql`; faça backup, teste em staging e revise antes de planejar a migração de produção. Não mova esse arquivo para `supabase/migrations/` sem confirmar que o banco tem exatamente o esquema legado.

Como a integração do Supabase aplica migrations após push, não publique uma migration nova sem revisar qual projeto/branch será alterado. Nenhuma migration foi aplicada por esta preparação.

As políticas RLS limitam as leituras e alterações aos membros do mesmo negócio. Exclusões de clientes e cobranças são arquivamentos feitos pelo aplicativo; os dados e o histórico são preservados. Não conceda acesso a outras tabelas sem revisar suas políticas.

## Variáveis de ambiente

Copie `.env.example` para `.env.local` e informe:

| Variável | Finalidade |
| --- | --- |
| `VITE_SUPABASE_URL` | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Chave pública `anon`/publishable do projeto |

Esses valores são incluídos no bundle do navegador; somente a chave pública é apropriada. As permissões e RLS do Supabase precisam estar corretas. Se usar um domínio Supabase personalizado, ajuste também `connect-src` no `vercel.json` e `netlify.toml`.

## Desenvolvimento e build

Após autorizar a instalação de dependências, na pasta do projeto:

```sh
npm install
cp .env.example .env.local
# Edite .env.local com os valores do Supabase
npm test
npm run build
npm run dev
```

O build de produção é escrito em `dist/`. `npm run preview` serve esse build localmente. O teste atual cobre regras de status, filtros, lembretes e validação de entrada sem acessar dados reais.

## Publicação

### GitHub Pages

O workflow `.github/workflows/pages.yml` testa, compila e publica o site quando há push para `main`. O projeto usa o caminho correto para um GitHub Pages de repositório, por exemplo `https://fofinho0711.github.io/contacerta/`.

1. No GitHub, abra **Settings → Pages** e escolha **GitHub Actions** como fonte de publicação.
2. Em **Settings → Secrets and variables → Actions**, adicione `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` como secrets para habilitar o login. Sem esses valores, o site publica a tela informando que falta configuração e não permite entrar.
3. Em **Supabase → Authentication → URL Configuration**, permita a URL do Pages (`https://fofinho0711.github.io/contacerta/`) como redirect.
4. Faça push para `main` ou execute manualmente o workflow em **Actions**. O link aparecerá no job de deploy.

O repositório contém apenas código e não deve conter `.env.local` nem chaves de serviço. A chave `anon`/publishable é pública por natureza; RLS deve proteger os dados no Supabase.

### Vercel

1. Importe o repositório na Vercel.
2. Cadastre `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` nas variáveis do projeto, para todos os ambientes desejados.
3. Use `npm run build` como comando de build e `dist` como diretório de saída.
4. Publique manualmente e adicione o domínio final à lista de redirecionamentos permitidos no Supabase.

`vercel.json` define cabeçalhos de segurança. A publicação não é feita pelo projeto automaticamente.

### Netlify

1. Importe o repositório no Netlify.
2. Use `npm run build` como comando de build e `dist` como diretório de publicação.
3. Cadastre as mesmas duas variáveis de ambiente e publique manualmente.
4. Adicione o domínio final à lista de redirecionamentos permitidos no Supabase.

`netlify.toml` define o build e os cabeçalhos de segurança.

Em hospedagem própria, sirva somente o conteúdo de `dist/` por HTTPS e configure os cabeçalhos equivalentes. Não publique arquivos `.env`, backups ou chaves secretas.

## Funcionalidades e limites operacionais

- Clientes e cobranças podem ser cadastrados, editados e arquivados; cobranças podem ser marcadas como pagas ou reabertas.
- A busca e os filtros de status e período são aplicados às cobranças carregadas.
- Pagamentos e estornos ficam no histórico. O painel mostra totais em aberto, próximos, vencidos e recebidos no mês.
- Lembretes aparecem no painel. Notificações do navegador exigem permissão e o aplicativo aberto; **não** há envio de e-mail, SMS ou push quando o navegador está fechado.
- O botão de importação aceita backup JSON legado de até 2 MB e 1.000 cobranças. Os dados locais originais não são apagados. A exportação local lê somente o navegador em que o aplicativo antigo foi usado.
- A lista de histórico exibe os 2.000 eventos mais recentes.

## Validação e estado desta entrega

`node --test` e verificações de sintaxe JavaScript podem ser executados sem instalar pacotes. O build Vite requer as dependências. A integração ponta a ponta requer variáveis e um projeto Supabase de teste; autenticação, RLS, convites e migração não podem ser considerados validados sem esse ambiente. Não execute scripts SQL em produção sem backup, revisão e autorização.
