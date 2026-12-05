# Caderno de Viagem: como pôr a app online

## 1. Publicar no GitHub Pages (grátis)
1. Cria uma conta em github.com (se ainda não tiveres).
2. Cria um repositório novo, por exemplo `caderno-viagem` (pode ser público; os teus dados NÃO ficam lá, só o código).
3. Carrega todos os ficheiros desta pasta (Add file › Upload files).
4. Settings › Pages › Source: "Deploy from a branch", branch `main`, pasta `/ (root)` › Save.
5. Ao fim de 1–2 minutos a app fica em `https://<o-teu-utilizador>.github.io/caderno-viagem/`.
6. No telemóvel, abre esse link e escolhe "Adicionar ao ecrã principal" para a instalar como app (funciona offline).

## 2. Ligar ao Google Drive (uma vez)
1. Vai a console.cloud.google.com e cria um projeto (ex.: "Caderno de Viagem").
2. APIs e serviços › Biblioteca › ativa a **Google Drive API**.
3. APIs e serviços › Ecrã de consentimento OAuth (Google Auth Platform): tipo **Externo**, nome da app, o teu email. Em "Público-alvo", publica a app ("Em produção") para o acesso não expirar; como só usa a permissão `drive.file`, não precisa de verificação.
4. Credenciais › Criar credenciais › **ID de cliente OAuth** › tipo "Aplicação Web".
   Em "Origens JavaScript autorizadas" põe `https://<o-teu-utilizador>.github.io`.
5. Copia o ID de cliente (termina em `.apps.googleusercontent.com`).
6. Na app: menu ⋯ › Sincronização com o Google Drive › cola o ID › Ligar ao Drive.
   (Opcional: cola-o também em `config.js` para não teres de o escrever em cada aparelho.)

Os quadros ficam numa pasta **Caderno de Viagem** no teu Drive (`caderno-viagem.json` + `imagens/`).
Cada aparelho guarda tudo localmente e funciona offline; quando há rede, junta as alterações dos vários aparelhos.
