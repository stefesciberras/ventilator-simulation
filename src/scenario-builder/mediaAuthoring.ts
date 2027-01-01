import type { CaseMediaRow } from '../caseMedia'
import { edumonAnaTeachingHost, edumonIcuTeachingHost } from '../teaching/hosts/edumon'
import { eduventTeachingHost } from '../teaching/hosts/eduvent'
import type { SharedScenarioAuthoringDocument, SharedScenarioAuthoringStage, SharedScenarioAuthoringTrigger, SharedScenarioMediaContent } from '../teaching/scenario/authoringTypes'

export const mediaEnvironments = {
  mv: eduventTeachingHost.libraryEnvironmentId,
  anaesth: edumonAnaTeachingHost.libraryEnvironmentId,
  icu: edumonIcuTeachingHost.libraryEnvironmentId,
}

export function bindMedia(row: CaseMediaRow): SharedScenarioMediaContent {
  return { mediaId: row.id, storagePath: row.storage_path, title: row.title, mediaKind: row.media_kind, mimeType: row.mime_type }
}

export function emptyMedia(): SharedScenarioMediaContent {
  return { title: '', mediaKind: 'image', storagePath: '', mimeType: 'image/*' }
}

export function compatibleMediaTrigger(stage: SharedScenarioAuthoringStage<unknown>, type: SharedScenarioAuthoringTrigger['type']) {
  if (type === 'media-ended' || type === 'media-acknowledged') {
    return stage.kind === 'media' && !!stage.media?.storagePath?.trim() &&
      (type === 'media-acknowledged' || stage.media.mediaKind === 'video')
  }
  return true
}

export function directMedia(path: string) {
  return /^https?:\/\//i.test(path) || /^data:(image|video)\//i.test(path)
}

// Block ephemeral credentials before a document reaches cloud storage, export or publication.
export function mediaIssue(document: SharedScenarioAuthoringDocument<unknown>): string | null {
  for (const stage of document.stages) {
    if (stage.kind === 'media') {
      const media = stage.media
      if (!media || typeof media.storagePath !== 'string' || !media.storagePath.trim()) return `${stage.name}: choose a media item.`
      if (!['image', 'video'].includes(media.mediaKind) ||
          (media.mimeType && !media.mimeType.toLowerCase().startsWith(media.mediaKind + '/')) ||
          (/^data:/i.test(media.storagePath) && !media.storagePath.toLowerCase().startsWith('data:' + media.mediaKind + '/'))) {
        return `${stage.name}: the media type does not match the file.`
      }
      if (/^blob:|\/object\/sign\/|[?&](token|signature|x-amz-signature)=/i.test(media.storagePath) ||
          (media.mediaId && directMedia(media.storagePath) && media.mediaId !== media.storagePath)) {
        return `${stage.name}: select the original file instead of a temporary URL.`
      }
    }
    const branches = document.branches.filter(b => b.enabled !== false && (!b.fromStageId || b.fromStageId === stage.id))
    const triggers = [...(stage.triggers ?? []), ...branches.flatMap(b => b.triggers?.length ? b.triggers : [b.trigger])]
    for (const trigger of triggers) {
      if (!compatibleMediaTrigger(stage, trigger.type)) {
        return `${stage.name}: change the ${trigger.type === 'media-ended' ? 'Video finished' : 'Media acknowledged'} path or select compatible media.`
      }
    }
  }
  return null
}
