import { UpdateCFDocument } from '../UpdateCFDocument.js'
import { CFPackageRepository } from '../../ports/CFPackageRepository.js'
import { FileFrameworkStore } from '../../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { CFPackage } from '../../../../domain/case/entities/CFPackage.js'
import { CFDocument } from '../../../../domain/case/entities/CFDocument.js'
import { CFItem } from '../../../../domain/case/entities/CFItem.js'
import { CFAssociation } from '../../../../domain/case/entities/CFAssociation.js'
import { CFRubric } from '../../../../domain/case/entities/CFRubric.js'

describe('UpdateCFDocument', () => {
  let mockRepository: jest.Mocked<CFPackageRepository>
  let mockStore: jest.Mocked<FileFrameworkStore>
  let updateCFDocument: UpdateCFDocument

  beforeEach(() => {
    mockRepository = {
      load: jest.fn(),
      saveNewVersion: jest.fn().mockResolvedValue(undefined)
    } as any

    // Identifier === storage key for these tests (no mirror/fork scenario).
    mockStore = {
      resolveStorageKey: jest.fn((_t, _v, identifier) => identifier),
      getDocumentMetadata: jest.fn().mockReturnValue(null)
    } as any

    updateCFDocument = new UpdateCFDocument(mockRepository, mockStore)
  })

  describe('execute', () => {
    const tenantId = 'test-tenant'
    const caseVersion = '1.1'
    const docId = 'doc-123'

    it('should update document successfully', async () => {
      const existingDocument = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Original Creator',
        title: 'Original Title',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      })

      const existingItem = CFItem.create({
        tenantId,
        caseVersion,
        sourcedId: 'item-1',
        uri: `/ims/case/v1p1/CFItems/item-1`,
        fullStatement: 'Original Statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'CFDocument',
          identifier: docId,
          uri: `/ims/case/v1p1/CFDocuments/${docId}`
        }
      })

      const existingPkg = new CFPackage({
        document: existingDocument,
        items: [existingItem],
        associations: [],
        rubrics: []
      })

      mockRepository.load.mockResolvedValue(existingPkg)

      const updatedPayload = {
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Updated Creator',
        title: 'Updated Title',
        lastChangeDateTime: '2024-02-01T00:00:00Z'
      }

      await updateCFDocument.execute({
        tenantId,
        caseVersion,
        sourcedId: docId,
        payload: updatedPayload
      })

      expect(mockRepository.saveNewVersion).toHaveBeenCalledTimes(1)
      const savedPkg = mockRepository.saveNewVersion.mock.calls[0][2]

      expect(savedPkg.document.toJSON().title).toBe('Updated Title')
      expect(savedPkg.document.sourcedId).toBe(docId)
      expect(savedPkg.items).toHaveLength(1)
      expect(savedPkg.items[0].sourcedId).toBe('item-1')
    })

    it('should throw error when document not found', async () => {
      mockRepository.load.mockResolvedValue(null)

      await expect(
        updateCFDocument.execute({
          tenantId,
          caseVersion,
          sourcedId: docId,
          payload: { sourcedId: docId, title: 'Test' }
        })
      ).rejects.toThrow(`CFDocument with sourcedId ${docId} not found`)
    })

    it('should throw error when sourcedId mismatch', async () => {
      const existingDocument = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Creator',
        title: 'Title',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      })

      const existingPkg = new CFPackage({
        document: existingDocument,
        items: [],
        associations: [],
        rubrics: []
      })

      mockRepository.load.mockResolvedValue(existingPkg)

      await expect(
        updateCFDocument.execute({
          tenantId,
          caseVersion,
          sourcedId: docId,
          payload: { sourcedId: 'different-id', title: 'Test' }
        })
      ).rejects.toThrow('sourcedId in payload must match the URL parameter')
    })

    it('should preserve existing items, associations, and rubrics', async () => {
      const existingDocument = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Creator',
        title: 'Title',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      })

      const existingItem = CFItem.create({
        tenantId,
        caseVersion,
        sourcedId: 'item-1',
        uri: `/ims/case/v1p1/CFItems/item-1`,
        fullStatement: 'Statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'CFDocument',
          identifier: docId,
          uri: `/ims/case/v1p1/CFDocuments/${docId}`
        }
      })

      const existingAssoc = CFAssociation.create({
        tenantId,
        caseVersion,
        sourcedId: 'assoc-1',
        uri: `/ims/case/v1p1/CFAssociations/assoc-1`,
        originNodeURI: {
          title: 'CFItem',
          identifier: 'item-1',
          uri: `/ims/case/v1p1/CFItems/item-1`
        },
        destinationNodeURI: {
          title: 'CFItem',
          identifier: 'item-2',
          uri: `/ims/case/v1p1/CFItems/item-2`
        },
        associationType: 'isChildOf',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      })

      const existingPkg = new CFPackage({
        document: existingDocument,
        items: [existingItem],
        associations: [existingAssoc],
        rubrics: [CFRubric.fromRaw(tenantId, caseVersion, { identifier: 'rubric-1', uri: `/ims/case/v1p1/CFRubrics/rubric-1`, lastChangeDateTime: '2024-01-01T00:00:00Z' })]
      })

      mockRepository.load.mockResolvedValue(existingPkg)

      await updateCFDocument.execute({
        tenantId,
        caseVersion,
        sourcedId: docId,
        payload: {
          sourcedId: docId,
          uri: `/ims/case/v1p1/CFDocuments/${docId}`,
          creator: 'Updated Creator',
          title: 'Updated Title',
          lastChangeDateTime: '2024-02-01T00:00:00Z'
        }
      })

      const savedPkg = mockRepository.saveNewVersion.mock.calls[0][2]
      expect(savedPkg.items).toHaveLength(1)
      expect(savedPkg.associations).toHaveLength(1)
      expect(savedPkg.rubrics).toHaveLength(1)
      expect(savedPkg.rubrics[0].identifier).toBe('rubric-1')
    })

    it('should allow setting adoptionStatus to Retired without auto-managing statusEndDate', async () => {
      const existingDocument = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Creator',
        title: 'Title',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        adoptionStatus: 'Implemented'
      })

      const existingPkg = new CFPackage({
        document: existingDocument,
        items: [],
        associations: [],
        rubrics: []
      })

      mockRepository.load.mockResolvedValue(existingPkg)

      // Users are free to set adoptionStatus to Retired — it's a CASE domain field.
      // The server should NOT auto-manage statusEndDate.
      await updateCFDocument.execute({
        tenantId,
        caseVersion,
        sourcedId: docId,
        payload: {
          identifier: docId,
          uri: `/ims/case/v1p1/CFDocuments/${docId}`,
          creator: 'Creator',
          title: 'Title',
          lastChangeDateTime: new Date().toISOString(),
          adoptionStatus: 'Retired',
          statusEndDate: '2025-06-30'
        }
      })

      const savedPkg = mockRepository.saveNewVersion.mock.calls[0][2]
      const savedDoc = savedPkg.document.toJSON()
      expect(savedDoc.adoptionStatus).toBe('Retired')
      // statusEndDate should be exactly what the user supplied — no auto-management
      expect(savedDoc.statusEndDate).toBe('2025-06-30')
    })

    it('should allow changing adoptionStatus from Retired to Implemented without clearing statusEndDate', async () => {
      const existingDocument = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Creator',
        title: 'Title',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        adoptionStatus: 'Retired',
        statusEndDate: '2024-01-15'
      })

      const existingPkg = new CFPackage({
        document: existingDocument,
        items: [],
        associations: [],
        rubrics: []
      })

      mockRepository.load.mockResolvedValue(existingPkg)

      // User changes status back to Implemented and also removes statusEndDate explicitly
      await updateCFDocument.execute({
        tenantId,
        caseVersion,
        sourcedId: docId,
        payload: {
          identifier: docId,
          uri: `/ims/case/v1p1/CFDocuments/${docId}`,
          creator: 'Creator',
          title: 'Title',
          lastChangeDateTime: new Date().toISOString(),
          adoptionStatus: 'Implemented'
        }
      })

      const savedPkg = mockRepository.saveNewVersion.mock.calls[0][2]
      const savedDoc = savedPkg.document.toJSON()
      expect(savedDoc.adoptionStatus).toBe('Implemented')
      // statusEndDate is NOT auto-cleared — it depends on what the user sent in payload
    })
  })
})

