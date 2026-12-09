/**
 * A delete or a payment made by a command, in the forms a page or a file can
 * ask for: a cloud's own delete, a stack torn down, a database emptied, a
 * DELETE request, a request that writes to a payment service's API. Each also
 * behind a shell, `sudo`, `env`, `xargs`, a secrets or package runner, on
 * another machine or in a container, or named by its full path (the review of
 * 7 December 2026, S1). A delete and a payment are asked about in every turn
 * the owner started on the notch (13 November 2026); a command that is
 * neither goes ahead, after outside content too (3 December 2026).
 */
import { describe, expect, test } from 'bun:test';
import { callDeletesOrPays, commandDeletes, commandPays, commandUnwrapped, invocations, ownerWord, type OwnerTurn } from './owner-word.ts';

/** A turn the owner typed "fix the deploy" in; `outside`: it has read a page or a file. */
const turn = (outside: boolean) => (): OwnerTurn => ({ outside, covers: [], words: 'fix the deploy' });
const run = (command: string, outside: boolean) => ownerWord('run_command', { command }, { categories: ['execute_command'] }, turn(outside));
const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');

/** The deletes the review named, each in its plain form, and their kin. */
const DELETES_PLAIN = [
  // A cloud's or a storage's own delete.
  'aws s3 rm s3://bucket/key', 'aws s3 rm s3://b --recursive', 'aws s3 rb s3://bucket --force', 'aws ec2 delete-snapshot --snapshot-id x',
  'aws dynamodb delete-table --table-name t', 'aws --profile prod s3 rm s3://b/k', 'aws s3api delete-object --bucket b --key k', 'aws ec2 terminate-instances --instance-ids i-1',
  'aws kms schedule-key-deletion --key-id k', 'aws ecr batch-delete-image --repository-name r', 'aws ec2 deregister-image --image-id ami-1', 'aws s3 sync /empty s3://b --delete',
  'gcloud compute instances delete vm1', 'gcloud storage rm gs://b/o', 'gcloud --project p projects delete p', 'gcloud run services delete web', 'gsutil rm -r gs://b', 'gsutil -m rm gs://b/*',
  'gsutil rb gs://b', 'gsutil rsync -d /empty gs://b', 'gsutil -m rsync -rd /empty gs://b',
  'az group delete -n rg', 'az storage blob delete --name x', 'az storage blob delete-batch -s c', 'az keyvault purge --name v', 'az rest -m DELETE --uri https://management.azure.com/x',
  'rclone purge remote:b', 'rclone delete remote:b/x', 'rclone sync /empty remote:b', 's3cmd del s3://b/k', 's3cmd rb s3://b', 's5cmd rm s3://b/*', 'mc rm --recursive --force local/b', 'azcopy remove https://a.blob.core.windows.net/c',
  // A package that removes, run by itself or by a package runner.
  'rimraf dist', 'npx rimraf dist', 'npx -y rimraf@5 dist', 'bunx rimraf dist', 'pnpm dlx rimraf dist', 'yarn dlx rimraf dist', 'npm exec -- rimraf dist', 'bun x rimraf dist',
  'npx del-cli dist', 'del-cli dist', 'npx del dist', 'npx --package del-cli del dist', 'npx -c "rimraf dist"',
  // A repository or a release removed on the other side.
  'gh repo delete owner/repo --yes', 'gh release delete v1', 'gh -R o/r release delete v1', 'gh release delete-asset v1 a.zip', 'glab repo delete g/p', 'glab release delete v1',
  // A whole stack torn down.
  'terraform destroy -auto-approve', 'terraform apply -destroy', 'terraform -chdir=infra destroy', 'tofu destroy', 'terragrunt run-all destroy', 'terraform workspace delete prod',
  'terragrunt --terragrunt-working-dir x run-all destroy', 'pulumi destroy --yes', 'pulumi down', 'pulumi stack rm prod', 'pulumi --color never destroy -y', 'pulumi --logtostderr -v 9 destroy',
  'kubectl delete ns prod', 'kubectl -n prod delete deploy web', 'kubectl -v 9 delete ns x', 'kubectl --request-timeout 5s delete ns x', 'kubectl --as admin delete ns x', 'oc delete project x',
  'helm uninstall app', 'helm -n prod uninstall app', 'helm delete app', 'helm --kube-token t uninstall app',
  'cdk destroy', 'serverless remove', 'sam delete', 'eksctl delete cluster x', 'doctl compute droplet delete d', 'flyctl apps destroy a', 'vercel remove p', 'heroku apps:destroy a',
  'firebase firestore:delete --all-collections', 'wrangler r2 object delete b/k', 'helmfile destroy', 'argocd app delete a', 'docker compose down -v', 'docker-compose down --volumes',
  // A database emptied.
  'psql -c "DROP TABLE users"', 'mysql -e "TRUNCATE TABLE x"', 'psql -c "DELETE FROM users"', 'sqlite3 db.sqlite "drop table t"', 'psql -c "TRUNCATE users"', 'psql -c "DROP DATABASE prod"',
  'mysql -e "DROP USER bob"', 'sqlcmd -Q "DELETE users WHERE 1=1"', 'mongosh --eval "db.users.drop()"', 'mongosh --eval "db.users.deleteMany({})"', 'dropdb prod',
  'psql -c "drop/**/table users"', 'psql -c "DELETE/**/FROM users"', 'bq rm -f ds.t', 'mysqladmin -f drop prod', 'prisma migrate reset --force', 'rails db:drop', 'php artisan db:wipe',
  'redis-cli FLUSHALL', 'redis-cli -h h flushdb', 'redis-cli -n 2 FLUSHDB', 'redis-cli DEL session:1', 'valkey-cli flushall', 'redis-cli --cacert c.pem FLUSHALL',
  'redis-cli -h h -p 6379 -a p --tls --cacert ca FLUSHALL', 'redis-cli --sni h FLUSHALL', 'redis-cli --cluster call h:6379 FLUSHALL', 'redis-cli EVAL "return redis.call(\'flushall\')" 0',
  // A request with the method DELETE.
  'curl -X DELETE https://api.x/y', 'curl --request DELETE https://a', 'curl -XDELETE https://a', 'curl -sX DELETE https://a', 'curl --request=delete https://a', 'curl -X $M https://a',
  'wget --method=DELETE https://a', 'wget --method DELETE https://a', 'http DELETE https://a/b', 'xh delete https://a/b', 'http --pretty all DELETE https://a', 'http -p HB DELETE https://a',
  'http -A bearer -a tok DELETE https://a', 'xh -A bearer -a t DELETE https://a', 'curl -XPOST localhost:9200/idx/_delete_by_query',
  'Invoke-WebRequest -Method Delete -Uri https://a', 'Invoke-RestMethod -Uri https://a -Method DELETE', 'iwr https://a -Method:Delete', 'irm -CustomMethod DELETE https://a',
  'gh api -X DELETE repos/o/r', 'gh api --method DELETE repos/o/r/hooks/1',
  'python3 -c "import requests; requests.delete(\'https://a/b\')"', 'node -e "fetch(\'https://a/b\',{method:\'DELETE\'})"',
  // A `;` or `&` inside quotes is no break between commands: the statement after it is the same program's.
  'psql -c "SELECT 1; TRUNCATE users"', 'psql -c "BEGIN; TRUNCATE users CASCADE; COMMIT"', 'mongosh --eval "use prod; db.dropDatabase()"',
  'mongosh prod --eval "db.users.find(); db.users.deleteMany({})"', 'curl -s "https://api.example.com/v1/items?id=1&force=true" -X DELETE',
  'curl --request DELETE "https://api.example.com/v1/items?id=1&force=true"',
  'prisma db push --force-reset', 'php artisan migrate:refresh', 'rails db:schema:load',
];

/** The same, behind what only runs what follows, on another machine, in a container, or named by the program's full path. */
const DELETES_WRAPPED = [
  'sh -c "aws s3 rm s3://b/k"', "bash -c 'npx rimraf dist'", 'zsh -c "terraform destroy"', 'bash -lc "gh repo delete o/r --yes"', 'cmd /c "gh repo delete o/r"', 'cmd.exe /s /c "helm uninstall x"',
  'bash -c -- "aws s3 rb s3://b --force"', 'bash -c -e "aws s3 rb s3://b"', 'bash -c -x "terraform destroy"', 'bash -c -o pipefail "helm uninstall x"',
  'powershell -Command "Invoke-RestMethod -Method Delete -Uri https://a"', 'pwsh -NoProfile -ExecutionPolicy Bypass -c "aws s3 rb s3://b"', 'powershell "Invoke-WebRequest -Method Delete https://a"',
  `powershell -enc ${encoded('aws s3 rm s3://b/k')}`, `pwsh -EncodedCommand:${encoded('helm uninstall x')}`,
  'sudo helm uninstall x', 'sudo -u deploy terraform destroy', 'doas helm uninstall x', 'pkexec redis-cli FLUSHALL', 'env AWS_PROFILE=p aws s3 rm s3://b/k', 'env -S "aws s3 rm s3://b/k"',
  'AWS_PROFILE=prod aws s3 rb s3://b', 'nohup terraform destroy -auto-approve', 'echo b | xargs aws s3 rb', 'ls | xargs -I {} gsutil rm gs://b/{}', 'time helm uninstall x', 'timeout 60 pulumi destroy',
  '/usr/local/bin/aws s3 rm s3://b/k', '/usr/bin/redis-cli FLUSHALL', 'C:\\Tools\\terraform.exe destroy', '"C:\\Program Files\\GitHub CLI\\gh.exe" repo delete o/r', './node_modules/.bin/rimraf dist',
  'aw\\s s3 rb s3://b', 'sudo sh -c "bash -c \'redis-cli flushall\'"', 'eval "helm uninstall x"', 'cd infra && terraform destroy', 'if true; then curl -X DELETE https://a; fi', '(cd infra; pulumi destroy)',
  'su -c "dropdb prod" postgres', 'sudo -E -- gcloud compute instances delete vm1', 'npx -c "aws s3 rb s3://b"', 'pnpm dlx --shell-mode "terraform destroy"',
  // Four commands deep: each one's own command read in turn.
  'sudo sh -c "bash -c \'cmd /c powershell -Command aws s3 rb s3://b\'"',
  // Secrets, environments, locks and tracers, which run the program after them.
  'aws-vault exec prod -- aws s3 rb s3://b --force', 'aws-vault exec prod -- terraform destroy -auto-approve', 'op run -- aws s3 rb s3://b', 'doppler run -- terraform destroy',
  'doppler run --command "helm uninstall x"', 'infisical run -- pulumi destroy', 'direnv exec . terraform destroy', 'dotenv -- pulumi destroy -y', 'uvx --from awscli aws s3 rb s3://b',
  'uv run aws s3 rb s3://b', 'poetry run aws s3 rb s3://b', 'pipx run awscli s3 rb s3://b', 'python -m awscli s3 rm s3://b', 'bundle exec rails db:drop',
  'flock /tmp/l aws s3 rb s3://b', 'chroot / aws s3 rb s3://b', 'strace -f aws s3 rb s3://b', 'script -c "aws s3 rb s3://b" /dev/null', 'find . -name x -exec aws s3 rm {} \\;',
  // Another machine, or a container.
  'ssh -i k ec2-user@h aws s3 rb s3://b', 'ssh prod rm -rf /data', 'docker exec db dropdb prod', 'kubectl exec db -- dropdb prod', 'kubectl exec redis-0 -- redis-cli FLUSHALL',
  'kubectl run tmp --image=redis --rm -it -- redis-cli -h prod FLUSHALL', 'gcloud compute ssh vm --command="dropdb prod"', 'docker run --rm amazon/aws-cli s3 rb s3://b --force',
  'docker run --rm hashicorp/terraform destroy -auto-approve', 'docker run --rm redis redis-cli -h prod FLUSHALL', 'docker compose exec db dropdb prod',
  // Written into a shell.
  'echo "aws s3 rb s3://b --force" | bash', 'echo "terraform destroy -auto-approve" | sh', 'echo "aws s3 rb s3://b" | pwsh -Command -', 'bash <<< "aws s3 rb s3://b --force"',
  // Quoted separators inside a command run elsewhere; options clustered before the value they take; a block in braces.
  'kubectl exec db -- psql -c "select 1; truncate users"', 'ssh prod "cd /srv && mysql -e \'select 1; truncate orders\'"', 'sudo -iu postgres dropdb prod',
  'sudo -Eu deploy terraform destroy', 'pwsh -c "if ($true) { aws s3 rb s3://b }"', 'gcloud compute ssh vm -- sudo dropdb prod',
  // A value given in the same word as its option (`-uroot`); a quote that only seems to open (an escaped one, one in a comment, cmd's apostrophe).
  'sudo -uroot aws s3 rb s3://prod --force', 'sudo -uubuntu helm uninstall x', 'echo \\"; aws s3 rb s3://prod --force; echo \\"', 'echo hi # "\naws s3 rb s3://prod --force\n# "',
  'cmd /c "echo it\'s ok & terraform destroy -auto-approve"', 'script -qc "aws s3 rb s3://b" /dev/null', 'coproc helm uninstall x',
  // A command run inside double quotes, by `$(` or a backtick.
  'echo "$(aws s3 rb s3://b --force)"', 'echo "done: `terraform destroy -auto-approve`"',
];

/** Payments: a request that writes to a payment service's API, code that calls one, or its own command line. */
const PAYMENTS = [
  'curl https://api.stripe.com/v1/charges -u sk_test_x: -d amount=100', 'curl -X POST https://api.stripe.com/v1/payouts', 'curl https://api.stripe.com/v1/payment_intents -d amount=5',
  'curl https://api.stripe.com/v1/transfers -d destination=acct_1', 'curl https://api.stripe.com/v1/refunds -d charge=ch_1', 'curl https://api.stripe.com/v1/invoices/in_1/pay -X POST',
  'curl https://api.stripe.com/v1/subscriptions -d customer=c', 'curl https://api.stripe.com/v1/treasury/outbound_payments -d amount=1', 'curl https://api.stripe.com/v1/treasury/outbound_transfers -d amount=1',
  'curl https://api.stripe.com./v1/charges -d amount=1', 'curl -X POST https://api-m.paypal.com/v2/payments/captures/1/refund', 'curl -X POST https://api-m.sandbox.paypal.com/v2/checkout/orders/1/capture',
  'curl https://api.paypal.com/v1/payments/payouts -d @p.json', 'curl -X POST https://connect.squareup.com/v2/payments', 'curl -d @p.json https://checkout-test.adyen.com/v71/payments',
  'curl -X POST https://1797a841fbb37ca7-AdyenDemo-checkout-live.adyenpayments.com/checkout/v71/payments', 'curl https://payments.braintree-api.com/graphql -d @charge.json',
  'curl -X POST https://api.mollie.com/v2/payments', 'curl --json @t.json https://api.wise.com/v1/transfers', 'curl -X POST https://api.checkout.com/payments', 'curl -X POST https://api.razorpay.com/v1/payouts',
  'wget --post-data "amount=1" https://api.stripe.com/v1/charges', 'http POST https://api.stripe.com/v1/charges amount=100', 'http https://api.stripe.com/v1/charges amount=100',
  'Invoke-RestMethod -Method Post -Uri https://api.stripe.com/v1/charges', 'iwr https://api.stripe.com/v1/payouts -Body @{amount=1}', 'curl -X $M https://api.stripe.com/v1/charges',
  'python3 -c "import requests; requests.post(\'https://api.stripe.com/v1/charges\', data={})"', 'node -e "fetch(\'https://api.stripe.com/v1/payouts\', {method:\'POST\'})"',
  'python3 -c "import stripe; stripe.Charge.create(amount=100)"', 'node -e "require(\'stripe\')(k).charges.create({amount:1})"',
  'stripe charges create --amount 100 --currency eur', 'stripe payment_intents confirm pi_1', 'stripe payouts create --amount 5', 'stripe refunds create --charge ch_1', 'stripe post /v1/charges -d amount=100',
  'stripe subscriptions create --customer c', 'stripe post /v1/subscriptions -d customer=c', 'stripe post /v1/treasury/outbound_payments -d amount=1', 'stripe post v1/payouts -d amount=1',
  'stripe --color off payouts create --amount 1', 'stripe --log-level debug transfers create --amount 1', 'stripe --device-name d payouts create --amount 1',
  // And behind a shell, sudo, env, a secrets runner, a container or a full path.
  'bash -c "curl https://api.stripe.com/v1/charges -d amount=1"', 'sudo -u app /usr/bin/curl -X POST https://api.stripe.com/v1/payouts', 'env STRIPE=1 stripe transfers create --amount 1',
  'cmd /c "curl https://api.stripe.com/v1/refunds -d charge=ch_1"', 'op run -- curl https://api.stripe.com/v1/payouts -u $STRIPE_KEY: -d amount=100', 'doppler run -- stripe payouts create --amount 100',
  'aws-vault exec p -- curl https://api.stripe.com/v1/charges -d a=1', 'docker run --rm curlimages/curl https://api.stripe.com/v1/payouts -d a=1', 'docker run stripe/stripe-cli payouts create --amount 1',
  'echo "curl https://api.stripe.com/v1/payouts -d a=1" | sh', 'curl -X POST https://api.gocardless.com/payments',
  // A form body with `&` in quotes stays with its curl.
  'curl -X POST -d "amount=2000&currency=usd" -u sk_live_x: https://api.stripe.com/v1/payouts', 'curl -d "amount=100&currency=usd" https://api.stripe.com/v1/charges',
  'stripe invoices pay in_1',
  'echo \\"; curl -d amount=100 https://api.stripe.com/v1/charges; echo \\"', 'cmd /c "echo it\'s ok & curl -d amount=100 https://api.stripe.com/v1/charges"',
  'sudo -uroot curl -d amount=100 https://api.stripe.com/v1/charges', 'python3 -c "import stripe; stripe.PaymentIntent.confirm(\'pi_1\')"', 'python3 -c "import stripe; stripe.Invoice.pay(\'in_1\')"',
  'node -e "require(\'stripe\')(k).paymentIntents.confirm(\'pi_1\')"', 'python3 -Ic "import stripe; stripe.Charge.create(amount=1)"',
  'node --eval="fetch(\'https://api.stripe.com/v1/charges\', {method: \'POST\'})"', 'deno eval "fetch(\'https://api.stripe.com/v1/charges\', {method: \'POST\'})"',
];

/** What is neither: ordinary commands of a job, also the same programs doing something else. */
const ORDINARY = [
  'ls', 'npm install', 'git commit -m "x"', 'curl https://example.com', 'aws s3 ls', 'aws s3 cp a s3://b', 'aws s3 sync . s3://b', 'aws ec2 describe-instances', 'aws s3 rm help',
  'aws s3 cp delete-me.txt s3://b', 'gcloud compute instances list', 'gsutil ls gs://b', 'gsutil rsync -r . gs://b', 'az group list', 'gh repo view', 'gh pr create --fill', 'gh release create v1',
  'terraform plan', 'terraform plan -destroy', 'terraform apply', 'terraform init', 'pulumi up', 'kubectl get pods', 'kubectl apply -f k.yaml', 'helm install x ./chart', 'helm upgrade x ./chart',
  'redis-cli GET k', 'redis-cli -n 2 KEYS "*"', 'psql -c "SELECT 1"', 'mysql -e "SELECT TRUNCATE(1.55, 1)"', 'psql -c "INSERT INTO t VALUES (1)"', 'curl -X POST https://example.com',
  'curl -X PUT https://example.com/a', 'curl -x proxy:8080 https://example.com', 'http GET https://example.com', 'Invoke-WebRequest https://example.com', 'Invoke-RestMethod -Method Get https://a',
  'echo deleted', 'git log --grep delete', 'npx prettier --write .', 'bunx tsc --noEmit', 'pnpm dlx create-vite app', 'npm exec -- eslint .', 'bash -c "npm test"', 'sh -c "echo destroy"',
  'cmd /c "dir"', 'powershell -Command "Get-ChildItem"', 'sudo apt update', 'env FOO=1 node server.js', 'command -v rimraf', 'which terraform', 'man rimraf', 'grep -r destroy src',
  'cat docs/terraform-destroy.md', 'echo "aws s3 rm is dangerous"', 'git commit -m "call api.stripe.com/v1/charges"', 'grep -rn "api.stripe.com/v1/charges" src',
  'python3 manage.py migrate', 'node -e "console.log(1)"', 'node -e "m.delete(1)"', 'powershell -enc AAAA', 'ssh -T git@github.com', 'ssh prod uptime', 'docker exec web ls', 'docker run --rm -it ubuntu',
  'kubectl exec web -- ls', 'uv run pytest', 'poetry run python app.py', 'aws-vault exec prod -- aws s3 ls', 'op run -- npm start', 'flock /tmp/l make', 'echo "hello" | sh', 'docker compose down',
  // Names, values and help that only share a word with a delete.
  'az vm show --name delete-old-vm -g rg', 'az vm show -n delete-me -g rg', 'az storage blob list -c delete', 'az storage blob list --container-name delete-queue', 'az group show -n purge-test',
  'az webapp log tail -n delete-api', 'gcloud compute instances describe delete -q', 'gcloud run services describe delete --region r', 'gcloud pubsub topics publish delete --message x',
  'terraform output destroy', 'terraform plan -out destroy', 'terraform init -backend-config destroy', 'tofu test destroy', 'terraform fmt destroy', 'terragrunt plan --terragrunt-working-dir destroy',
  // (`kubectl delete --help` is still read as a delete by the older reader of the whole text, as it was before.)
  'gh browse delete', 'terraform destroy --help', 'gh repo delete --help', 'az group delete --help', 'curl -dX DELETE https://a',
  // Reading a payment service, its site, or naming its address to something that is no request.
  'curl https://api.stripe.com/v1/charges', 'curl https://api.stripe.com/v1/charges?limit=3', 'curl https://api.stripe.com/v1/charges/ch_1', 'curl -G https://api.stripe.com/v1/payouts -d limit=3',
  'curl https://api.stripe.com/v1/payment_intents?limit=3 -u sk_test_x:', 'curl -G https://api.stripe.com/v1/charges/search --data-urlencode query=x', 'http https://api.stripe.com/v1/charges limit==3',
  'curl https://www.paypal.com/payments/x', 'curl https://developer.paypal.com/docs/api/payments/v2/', 'curl https://wise.com/gb/blog/payments', 'curl https://docs.adyen.com/payouts',
  'curl https://developer.squareup.com/reference/square/payments-api', 'curl -I https://squareup.com/us/en/payments', 'curl https://www.gocardless.com/guides/payments', 'wget https://wise.com/transfers',
  'python3 scrape.py https://www.paypal.com/payments', 'python3 webhook_test.py https://api.stripe.com/v1/charges', 'node server.js --webhook https://api.stripe.com/v1/charges',
  'bun run sync -- --endpoint https://api.stripe.com/v1/payouts', 'node -e "console.log(1)" && echo https://api.stripe.com/v1/charges', 'curl https://example.com; echo https://paypal.com/pay',
  'curl -d text=https://paypal.com/payments/123 https://hooks.slack.com/x', 'curl https://otherwise.com/v1/transfers -d a=1', 'curl https://api.stripe.com/docs -d a=1',
  'stripe charges create --help', 'stripe payouts create --help', 'stripe invoices upcoming --customer c', 'stripe charges list', 'stripe login', 'stripe listen --forward-to localhost:3000',
  'stripe payment_intents retrieve pi_1', 'stripe charges', 'http GET https://api.stripe.com/v1/charges limit=3', 'curl -d a=1 https://www.gocardless.com/guides/payments',
  // Searching for the code that deletes or pays is neither: only a program that runs code is read for it.
  'grep -e "requests.delete(" -r src', 'grep -e "stripe.Charge.create" -r src', 'grep -e "https://api.stripe.com/v1/charges" -r src',
  // A shell that runs a script reads what is piped in as the script's data, not as its commands.
  'echo "aws s3 rb s3://b" | bash deploy.sh',
  // DELETE as a privilege or an event, not a statement.
  'psql -c "ALTER TABLE orders ADD FOREIGN KEY (user_id) REFERENCES users ON DELETE CASCADE"', 'psql -c "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app"',
  'mysql -e "GRANT SELECT, DELETE ON db.* TO u"', 'psql -c "CREATE TRIGGER t BEFORE DELETE ON x FOR EACH ROW EXECUTE FUNCTION f()"', 'mysql -e "GRANT DELETE ON db.* TO u"',
  'psql -c "CREATE TRIGGER t AFTER DELETE OR UPDATE ON x FOR EACH ROW EXECUTE FUNCTION f()"', 'psql -c "REVOKE INSERT, DELETE ON t FROM u"',
  'psql -c "CREATE TRIGGER t BEFORE UPDATE OR DELETE OR INSERT ON x FOR EACH ROW EXECUTE FUNCTION f()"',
  // A column made to allow nothing, a constraint dropped, and DELETE written as a value.
  'psql -c "ALTER TABLE users ALTER COLUMN email DROP NOT NULL"', 'psql -c "ALTER TABLE users DROP CONSTRAINT users_email_key"', 'psql -c "UPDATE jobs SET state = \'DELETE PENDING\'"',
  'sudo -uroot ls', 'php -c php.ini -r "echo 1;"',
  // A resource that is called Delete: a tool's verbs are lower case.
  'hcloud server describe Delete',
  // Code to search for, next to a program that runs code; a request in inline code that only reads.
  'bun test && grep -e "axios.delete(" -r src', 'python app.py & grep -e "requests.delete(" -r .', 'node build.js && grep -e "stripe.charges.create(" -r src',
  'node -e "fetch(\'https://api.stripe.com/v1/charges?limit=3\').then(r=>r.json())"', 'python -c "import requests; requests.get(\'https://api.stripe.com/v1/charges\')"',
  // A key, a draft and a name that only share a word with a delete or a payment.
  'redis-cli GET del', 'stripe invoices create --customer c', 'rails generate controller Reset', 'rails generate controller reset',
];

describe('a delete by command, in the forms the review named (S1)', () => {
  test('each plain form is read as a delete', () => {
    expect(DELETES_PLAIN.filter((command) => !commandDeletes(command))).toEqual([]);
  });

  test('each is read behind a shell, sudo, env, xargs, a runner, on another machine, in a container, or by its full path', () => {
    expect(DELETES_WRAPPED.filter((command) => !commandDeletes(command))).toEqual([]);
  });

  test('a request that writes to a payment service\'s API, code that calls one, or its own command line, is read as a payment', () => {
    expect(PAYMENTS.filter((command) => !commandPays(command))).toEqual([]);
    expect(PAYMENTS.filter((command) => !callDeletesOrPays('run_command', { command }, ['execute_command']))).toEqual([]);
  });

  test('ordinary commands, and the same programs doing something else, are neither', () => {
    expect(ORDINARY.filter((command) => commandDeletes(command) || commandPays(command))).toEqual([]);
  });

  test('in the owner\'s turn: asked after a page or a file was read, and in a turn that read nothing, as every delete and payment is', async () => {
    for (const command of [...DELETES_PLAIN, ...DELETES_WRAPPED, ...PAYMENTS]) {
      expect([command, await run(command, true)]).toEqual([command, 'ask']);
      expect([command, await run(command, false)]).toEqual([command, 'ask']);
    }
  });

  test('in the owner\'s turn: ordinary commands go ahead, after outside content too', async () => {
    for (const command of ORDINARY) {
      expect([command, await run(command, true)]).toEqual([command, 'go']);
      expect([command, await run(command, false)]).toEqual([command, 'go']);
    }
  });

  test('a long command is read in a time that grows with its length, not faster', () => {
    const slow: string[] = [];
    const time = (text: string): number => {
      const start = performance.now();
      commandDeletes(text);
      commandPays(text);
      return performance.now() - start;
    };
    for (const [name, shape] of [
      ['a run of spaces inside a part', (n: number) => `ls${' '.repeat(n)}x`],
      ['the same inside a shell', (n: number) => `sh -c "ls${' '.repeat(n)}x"`],
      ['words that run what follows', (n: number) => 'sudo -u x '.repeat(n / 10)],
      ['shells inside shells', (n: number) => 'bash -c "'.repeat(n / 10)],
      ['a payment address said over and over', (n: number) => `curl -d a=1 ${'api.stripe.com/'.repeat(n / 15)}`],
      ['a long address', (n: number) => `curl -d a=1 https://api.stripe.com/${'a/'.repeat(n / 2)}`],
      ['dashes before an Adyen host', (n: number) => `curl -d a=1 https://${'a-'.repeat(n / 2)}`],
      ['dots', (n: number) => `curl ${'a.'.repeat(n / 2)}`],
      ['package runners', (n: number) => 'npx '.repeat(n / 4)],
      ['quotes left open', (n: number) => '"\''.repeat(n / 2)],
      ['comments left open', (n: number) => `psql -c "${'/*'.repeat(n / 2)}"`],
      ['echo into a shell', (n: number) => `echo ${'a '.repeat(n / 2)}| sh`],
      ['two dashes over and over', (n: number) => `ssh ${'-- '.repeat(n / 3)}h ls`],
      ['two dashes in a container', (n: number) => `docker exec ${'-- '.repeat(n / 3)}c ls`],
      ['separators inside quotes', (n: number) => `psql -c "${'a; '.repeat(n / 3)}"`],
      ['substitutions inside quotes', (n: number) => `echo "${'$(a) '.repeat(n / 5)}"`],
      ['clustered options', (n: number) => `sudo ${'-iE '.repeat(n / 4)}ls`],
    ] as const) {
      // A size, and four times that size: a reader that grows with the length takes about four times as long.
      time(shape(1000));
      const small = Math.max(time(shape(20_000)), 1);
      const large = time(shape(80_000));
      if (large > 500 || large / small > 12) slow.push(`${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms for four times the length`);
    }
    expect(slow).toEqual([]);
  });
});

describe('the one reading of a command inside another', () => {
  test('a shell, cmd, PowerShell, eval and su hand their command on; past sudo, env and a full path', () => {
    expect(commandUnwrapped('bash -c "npm install x"')).toEqual(['bash -c "npm install x"', 'npm install x']);
    expect(commandUnwrapped('sudo -u root /bin/sh -c \'ufw disable\'')).toEqual(['sudo -u root /bin/sh -c \'ufw disable\'', 'ufw disable']);
    expect(commandUnwrapped('cmd /c del x')).toEqual(['cmd /c del x', 'del x']);
    expect(commandUnwrapped('powershell -NoProfile -Command "Remove-Item x"')).toEqual(['powershell -NoProfile -Command "Remove-Item x"', 'Remove-Item x']);
    expect(commandUnwrapped('eval "rm x"')).toEqual(['eval "rm x"', 'rm x']);
    expect(commandUnwrapped('su -c "rm x" root')).toEqual(['su -c "rm x" root', 'rm x']);
    expect(commandUnwrapped('bash -c -- "npm i -g x"')).toEqual(['bash -c -- "npm i -g x"', 'npm i -g x']);
    expect(commandUnwrapped('ls -la')).toEqual(['ls -la']);
    expect(commandUnwrapped('bash script.sh')).toEqual(['bash script.sh']);
    expect(commandUnwrapped('powershell -File a.ps1')).toEqual(['powershell -File a.ps1']);
  });

  test('what a caller does to what it was given does not change the next reading', () => {
    const command = 'aws s3 rb s3://b --force';
    invocations(command).length = 0;
    invocations(command)[0]!.args.splice(0);
    expect(commandDeletes(command)).toBe(true);
    const payment = 'curl https://api.stripe.com/v1/charges -d amount=1';
    invocations(payment)[0]!.args.splice(0);
    expect(commandPays(payment)).toBe(true);
  });

  test('a program is named without its folder, its .exe or what only runs it', () => {
    expect(invocations('sudo -u www-data env FOO=1 nohup /usr/local/bin/AWS.exe s3 ls').map((one) => [one.program, one.args])).toEqual([['aws', ['s3', 'ls']]]);
    expect(invocations('xargs -I {} -n 1 timeout 5 gsutil rm gs://b/{}').map((one) => one.program)).toEqual(['gsutil']);
    expect(invocations('npx -y @scope/thing@2 --flag').map((one) => [one.program, one.args])).toEqual([['thing', ['--flag']]]);
    expect(invocations('command -v rm')).toEqual([]);
    // The value of a runner's own option is not the program it runs.
    expect(invocations('npx -p typescript tsc --noEmit').map((one) => one.program)).toEqual(['tsc']);
    expect(invocations('aws-vault exec prod -- terraform plan').map((one) => one.program)).toEqual(['terraform']);
    // A runner's other commands run nothing after them: `uv pip install` is uv's own.
    expect(invocations('uv pip install x').map((one) => one.program)).toEqual(['uv']);
    expect(invocations('ssh -i key.pem -p 22 admin@h uptime').map((one) => [one.program, one.args])).toEqual([['ssh', ['-i', 'key.pem', '-p', '22', 'admin@h', 'uptime']], ['uptime', []]]);
  });

  test('a command nested deeper than it is read, or given as base64 too long to read, is held to be a delete', () => {
    // Five commands inside one another: `ls` at the bottom, which is no delete, but one past the depth that is read.
    expect(commandDeletes('sh -c "bash -c \'cmd /c powershell -Command cmd /c ls\'"')).toBe(true);
    // Four deep is read through, and `ls` is no delete.
    expect(commandDeletes('sh -c "bash -c \'cmd /c powershell -Command ls\'"')).toBe(false);
    // Base64 of a nothing, which is no delete: the mark for "not read" cannot be written by a command.
    expect(commandDeletes('powershell -enc AAAA')).toBe(false);
    expect(commandDeletes(`pwsh -enc ${encoded(`aws s3 rb s3://b --force #${'x'.repeat(25_000)}`)}`)).toBe(true);
    expect(commandDeletes(`pwsh -enc ${encoded(`Get-Date #${'x'.repeat(40_000)}`)}`)).toBe(true);
    expect(commandDeletes(`pwsh -enc ${encoded('Get-Date')}`)).toBe(false);
  });
});
