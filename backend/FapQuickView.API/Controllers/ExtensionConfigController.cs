using FapQuickView.Service.Extension;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace FapQuickView.API.Controllers;

[ApiController]
[Route("api/v1/extension/config")]
public sealed class ExtensionConfigController(IOptions<ExtensionConfig> config) : ControllerBase
{
    [HttpGet]
    public ExtensionConfig Get() => config.Value;
}
