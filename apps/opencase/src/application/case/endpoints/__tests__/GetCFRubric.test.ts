import { GetCFRubric } from '../GetCFRubric.js'
import { CFPackageRepository } from '../../ports/CFPackageRepository.js'
import { FileFrameworkStore } from '../../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { CFPackage } from '../../../../domain/case/entities/CFPackage.js'
import { CFDocument } from '../../../../domain/case/entities/CFDocument.js'
import { CFRubric } from '../../../../domain/case/entities/CFRubric.js'

describe('GetCFRubric', () => {
  let mockRepository: jest.Mocked<CFPackageRepository>
  let mockStore: jest.Mocked<FileFrameworkStore>
  let getCFRubric: GetCFRubric

  beforeEach(() => {
    mockRepository = {
      load: jest.fn(),
      saveNewVersion: jest.fn()
    } as any

    mockStore = {
      getAllDocuments: jest.fn(),
      // Identifier === storage key for these tests (no mirror/fork scenario).
      resolveStorageKey: jest.fn((_t, _v, identifier) => identifier)
    } as any

    getCFRubric = new GetCFRubric(mockRepository, mockStore)
  })

  describe('execute', () => {
    const tenantId = 'test-tenant'
    const caseVersion = '1.1'
    const rubricId = 'rubric-123'

    it('should return null when rubric is not found', async () => {
      mockStore.getAllDocuments.mockReturnValue([])

      const result = await getCFRubric.execute({ tenantId, caseVersion, sourcedId: rubricId })

      expect(result).toBeNull()
    })

    it('should return CFRubric when found', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: 'doc-123',
        uri: '/ims/case/v1p1/CFDocuments/doc-123',
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      })

      const rubric = CFRubric.fromRaw(tenantId, caseVersion, {
        identifier: rubricId,
        uri: `/ims/case/v1p1/CFRubrics/${rubricId}`,
        lastChangeDateTime: '2024-01-01T00:00:00Z',
        title: 'Test Rubric'
      })

      const pkg = new CFPackage({
        document,
        items: [],
        associations: [],
        rubrics: [rubric]
      })

      mockStore.getAllDocuments.mockReturnValue([
        {
          sourcedId: 'doc-123',
          title: 'Test Document',
          lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
          currentFile: 'file.json'
        }
      ] as any)
      mockRepository.load.mockResolvedValue(pkg)

      const result = await getCFRubric.execute({ tenantId, caseVersion, sourcedId: rubricId })

      expect(result).toEqual(rubric.toJSON())
    })
  })
})













