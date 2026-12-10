{{/*
Chart name (overridable).
*/}}
{{- define "hookforge.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Fully-qualified release name.
*/}}
{{- define "hookforge.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "hookforge.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels (on every object).
*/}}
{{- define "hookforge.labels" -}}
helm.sh/chart: {{ include "hookforge.chart" . }}
{{ include "hookforge.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: hookforge
{{- end -}}

{{/*
Selector labels (stable across upgrades — never add version/chart here).
*/}}
{{- define "hookforge.selectorLabels" -}}
app.kubernetes.io/name: {{ include "hookforge.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "hookforge.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "hookforge.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{/*
Container image reference (tag defaults to the chart appVersion).
*/}}
{{- define "hookforge.image" -}}
{{- $repository := required "image.repository is required: build and publish your own Hookforge image" .Values.image.repository -}}
{{- if .Values.image.digest -}}
{{- if not (regexMatch "^sha256:[a-f0-9]{64}$" .Values.image.digest) -}}
{{- fail "image.digest must be sha256 followed by 64 lowercase hex digits" -}}
{{- end -}}
{{- printf "%s@%s" $repository .Values.image.digest -}}
{{- else -}}
{{- $tag := default .Chart.AppVersion .Values.image.tag -}}
{{- printf "%s:%s" $repository $tag -}}
{{- end -}}
{{- end -}}

{{/*
Name of the Secret holding app credentials (an existing one, or the chart's).
*/}}
{{- define "hookforge.secretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else -}}
{{- include "hookforge.fullname" . -}}
{{- end -}}
{{- end -}}

{{/*
Effective Postgres host/port: the in-cluster dev service when enabled, else external.
*/}}
{{- define "hookforge.dbHost" -}}
{{- if .Values.postgres.enabled -}}
{{- printf "%s-postgres" (include "hookforge.fullname" .) -}}
{{- else -}}
{{- required "externalDatabase.host is required when postgres.enabled=false" .Values.externalDatabase.host -}}
{{- end -}}
{{- end -}}

{{- define "hookforge.dbPort" -}}
{{- if .Values.postgres.enabled -}}5432{{- else -}}{{- .Values.externalDatabase.port -}}{{- end -}}
{{- end -}}

{{/*
Effective Redis host/port.
*/}}
{{- define "hookforge.redisHost" -}}
{{- if .Values.redis.enabled -}}
{{- printf "%s-redis" (include "hookforge.fullname" .) -}}
{{- else -}}
{{- required "externalRedis.host is required when redis.enabled=false" .Values.externalRedis.host -}}
{{- end -}}
{{- end -}}

{{- define "hookforge.redisPort" -}}
{{- if .Values.redis.enabled -}}6379{{- else -}}{{- .Values.externalRedis.port -}}{{- end -}}
{{- end -}}

{{/*
Async SQLAlchemy/Alembic URL — an explicit override wins, else composed from parts.
NOTE: composed form does not URL-encode the password; set secrets.databaseUrl if it
contains URL-reserved characters.
*/}}
{{- define "hookforge.databaseUrl" -}}
{{- if .Values.secrets.databaseUrl -}}
{{- .Values.secrets.databaseUrl -}}
{{- else -}}
{{- printf "postgresql+asyncpg://%s:%s@%s:%v/%s" .Values.externalDatabase.user .Values.externalDatabase.password (include "hookforge.dbHost" .) (include "hookforge.dbPort" .) .Values.externalDatabase.database -}}
{{- end -}}
{{- end -}}
