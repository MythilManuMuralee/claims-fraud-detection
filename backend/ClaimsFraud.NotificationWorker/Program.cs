using ClaimsFraud.NotificationWorker;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAlertWorker();

var app = builder.Build();
app.MapAlertWorker();
app.Run();
