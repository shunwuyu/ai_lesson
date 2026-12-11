import { Global, Module } from '@nestjs/common';
import { PipelineOrchestrator } from './pipeline.orchestrator';



@Global()
@Module({
  providers: [PipelineOrchestrator],
  exports: [PipelineOrchestrator],
})
export class PipelineModule {}